import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { loadCrests, paintAt } from "../../tools/car/crest-sweep.mjs";
import { loadParts } from "../../tools/car/parts-sweep.mjs";
import { loadAtlas } from "../../tools/car/livery-contrast.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { fnSource } from "../helpers/fn-source.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";

const source = (path) => fs.readFileSync(new URL("../../" + path, import.meta.url), "utf8");
// lumArr reads LiveryTex.lum at call time (#9201): hand the standalone file the real one.
let _texLum = null;
const texLum = () => _texLum || (_texLum = loadAtlas().LT.lum);
function load(extra = {}) {
  const ctx = vm.createContext({ LiveryTex: { lum: texLum() }, ...extra });
  vm.runInContext(source("js/car/livery-design.js"), ctx, { filename: absSrc("js/car/livery-design.js") });
  return { ctx, D: vm.runInContext("LiveryDesign", ctx) };
}
const plain = (value) => JSON.parse(JSON.stringify(value));

test("history coalesces a drag, isolates the original, and drops abandoned redo", () => {
  const { D } = load(), draft = { c1: "#000000", patternWidth: "70" }, h = D.history(draft, 3);
  draft.patternWidth = "60"; h.record(draft, true);
  draft.patternWidth = "50"; h.record(draft, true); h.record(draft);
  assert.equal(h.undo().patternWidth, "70");
  assert.equal(h.redo().patternWidth, "50");
  assert.equal(h.original().patternWidth, "70", "the original must not track the mutable draft");
  h.undo(); h.record({ ...draft, c1: "#ffffff" });
  assert.equal(h.canRedo(), false);
  for (let i = 0; i < 12; i++) h.record({ patternWidth: String(i) });
  let count = 0; while (h.undo()) count++;
  assert.equal(count, 3, "bounded history");
  assert.equal(h.original().c1, "#000000", "trimming history keeps comparison intact");
});

test("imported pattern controls are finite and bounded; zero offset survives", () => {
  const { D } = load();
  for (const [key, [min, max, fallback]] of Object.entries(D.RANGES)) {
    for (const value of [null, [], {}, "", "Infinity", "NaN", "constructor"]) assert.equal(D.value({ [key]: value }, key), fallback);
    assert.equal(D.value({ [key]: "-99999" }, key), min);
    assert.equal(D.value({ [key]: "99999" }, key), max);
  }
  assert.equal(D.value({ patternOffset: "0" }, "patternOffset"), 0);
});

function drawing() {
  const transforms = [], ops = [], stack = [];
  const ctx = { globalAlpha: 1, save() { stack.push(this.globalAlpha); }, restore() { this.globalAlpha = stack.pop(); },
    beginPath() {}, closePath() {}, clip() {}, rect() {},
    moveTo(...p) { ops.push(p); }, lineTo(...p) { ops.push(p); },
    fill() { ops.push([this.globalAlpha]); }, stroke() { ops.push([this.globalAlpha]); }, fillRect(...p) { ops.push(p); },
    transform(...p) { transforms.push(p); }, createLinearGradient() { return { addColorStop() {} }; },
  };
  const regions = { crest: { x: 0, y: 0, w: 200, h: 200 }, tail: { x: 200, y: 0, w: 200, h: 200 },
    spineSide: { x: 0, y: 200, w: 200, h: 200 }, spineSideL: { x: 200, y: 200, w: 200, h: 200 } };
  const flank = { zF: -0.66, zLen: 1.24, sTop: 0.21, sLen: 0.47 };
  const each = (fn) => {
    fn({ R: regions.spineSide, fx: (u) => 200 * (1 - u) });
    fn({ R: regions.spineSideL, fx: (u) => 200 + 200 * u });
  };
  return { ctx, regions, flank, each, transforms, ops, stack };
}
test("every design paints bounded finite artwork; legacy designs stay byte untouched", () => {
  const { D } = load();
  for (const id of D.PATTERNS) {
    const a = drawing();
    assert.equal(D.drawAtlas(a.ctx, { spineLogo: id, patternPlacement: "wrap", patternRepeat: "9999" }, a.regions, a.flank, a.each), true);
    assert.equal(a.transforms.length, 4, id + " covers all four regions");
    assert.ok(a.ops.length > 0 && a.ops.length < 20000, id + " has bounded work");
    assert.ok(a.ops.flat().every(Number.isFinite), id + " uses finite coordinates");
    assert.equal(a.stack.length, 0); assert.equal(a.ctx.globalAlpha, 1);
  }
  const a = drawing();
  assert.equal(D.drawAtlas(a.ctx, { spineLogo: "wrap" }, a.regions, a.flank, a.each), false);
  assert.equal(a.ops.length, 0); assert.equal(a.transforms.length, 0);
});

test("one wrap uses the same longitudinal station on crown and both flanks", () => {
  const { D } = load(), a = drawing();
  D.drawAtlas(a.ctx, { spineLogo: "contours", patternPlacement: "wrap" }, a.regions, a.flank, a.each);
  const project = (m, x, z) => [m[0] * x + m[2] * z + m[4], m[1] * x + m[3] * z + m[5]];
  const [crown, tail, right, left] = a.transforms;
  assert.ok(Math.abs(project(crown, 0, 1.28)[1]) < 1e-9);
  assert.ok(Math.abs(project(tail, 0, 1.28)[1] - 200) < 1e-9, "crown rear meets tail front");
  const z = 0.9, u = (z - 0.66) / 1.24;
  assert.ok(Math.abs(project(right, 0.21, z)[0] - 200 * (1 - u)) < 1e-9);
  assert.ok(Math.abs(project(left, -0.21, z)[0] - (200 + 200 * u)) < 1e-9);
  assert.ok(Math.abs(project(left, -0.21, z)[1] - 200) < 1e-9);
  for (const side of ["left", "right"]) {
    const b = drawing(); D.drawAtlas(b.ctx, { spineLogo: "ribbon", patternPlacement: "wrap", patternSide: side }, b.regions, b.flank, b.each);
    assert.equal(b.transforms.length, 3, "one flank excluded");
    assert.deepEqual(b.transforms[2], side === "left" ? left : right);
  }
});

test("regional finish overrides only painted vertices and allows gloss over global matte", () => {
  const ctx = vm.createContext({});
  vm.runInContext(source("js/car/car-material-shade.js") + source("js/car/car-materials.js"), ctx);
  const M = vm.runInContext("CarMaterials", ctx), paint = M.SURFACES.paint, carbon = M.SURFACES.carbon;
  const mesh = { mat: [paint, carbon, paint, paint, paint] };
  const sections = [{ name: "chassis", from: 0, to: 2 }, { name: "engineCover", from: 2, to: 3 },
    { name: "frontWing", from: 3, to: 4 }, { name: "halo", from: 4, to: 5 }];
  const liv = { finish: "matte", coverFinish: "gloss", wingFinish: "chrome", haloFinish: "satin" };
  M.applyFinish(mesh, liv.finish, sections, liv);
  assert.deepEqual(mesh.mat, [M.FINISH_SURFACE.matte, carbon, paint, M.FINISH_SURFACE.chrome, M.FINISH_SURFACE.satin]);
  assert.equal(M.finishOf(liv, "wingFinish"), "chrome");
  assert.equal(M.finishOf({ finish: "matte", wingFinish: "inherit" }, "wingFinish"), "matte");
  assert.equal(M.finishOf({ finish: "matte", wingFinish: "constructor" }, "wingFinish"), "matte");
  assert.match(source("js/game.js"), /finish = CarMaterials\.finishOf\(livery, "wingFinish"\)/, "moving aero uses the same regional finish");
});

test("wrap lettering gets a contrasting keyline on solid and gradient artwork", () => {
  const { RecCtx } = loadCrests(), strokes = [];
  class Canvas extends RecCtx {
    strokeText(text, x, y) { strokes.push({ text, x, y, color: this.strokeStyle }); }
  }
  const { ctx } = load({ document: { querySelector: () => null, createElement: () => ({ getContext: () => new Canvas() }) } });
  for (const file of ["js/core/log.js", "js/core/mat4.js", "js/data/teams.js", "js/car/crest-paths.js", "js/car/livery-graphics.js", "js/car/crest-draw.js", "js/car/liverytex.js"]) vm.runInContext(source(file), ctx);
  const LT = vm.runInContext("LiveryTex", ctx);
  for (const spineLogo of ["ribbon", "gradient"]) for (const spineSide of ["number", "code", "wordmark", "duo"]) {
    const liv = { c1: [0, 0, 0], c2: [1, 1, 1], cover: [0, 0, 0], spineLogo, spineSide,
      patternTint: [1, 1, 1], patternSecond: [0, 0, 0], patternWidth: "100", patternTaper: "0" };
    strokes.length = 0; LT.buildAtlas("mercedes", { ...liv, patternPlacement: "crown" }, 63, true, true);
    const before = strokes.filter((s) => s.color === "rgb(15,15,20)").length;
    strokes.length = 0; LT.buildAtlas("mercedes", { ...liv, patternPlacement: "wrap" }, 63, true, true);
    assert.ok(strokes.filter((s) => s.color === "rgb(15,15,20)").length > before, spineLogo + "/" + spineSide);
  }
});

test("actual car mesh retains geometry and carbon while regional finishes reach the moving wing", () => {
  const M = loadParts(), a = [0.2, 0.4, 0.7], b = [0.8, 0.2, 0.1];
  const opts = { measure: true, teamId: "mclaren", noWheels: true };
  const base = M.Car3D.buildComplete(a, b, { ...opts, livery: { halo: a } });
  const inherited = M.Car3D.buildComplete(a, b, { ...opts, livery: { halo: a, coverFinish: "inherit", wingFinish: "inherit", haloFinish: "inherit" } });
  assert.deepEqual(inherited.mat, base.mat, "old liveries keep their material IDs");
  const edited = M.Car3D.buildComplete(a, b, { ...opts, livery: { halo: a, coverFinish: "matte", wingFinish: "chrome", haloFinish: "satin" } });
  assert.deepEqual(edited.pos, base.pos, "paint tools never change the mechanical mesh");
  for (let i = 0; i < base.mat.length; i++) if (base.mat[i] !== 20) assert.equal(edited.mat[i], base.mat[i]);
  for (const [section, surface] of [["engineCover", 28], ["frontWing", 27], ["rearAssembly", 27], ["halo", 26]]) {
    const index = edited.parts.findIndex((p) => p.name === section), part = edited.parts[index];
    assert.ok(part, section);
    const from = edited.parts.slice(0, index).reduce((sum, p) => sum + p.vertices, 0);
    assert.ok(base.mat.slice(from, from + part.vertices).includes(20), section + " originally has paint");
    for (let i = from; i < from + part.vertices; i++) if (base.mat[i] === 20) assert.equal(edited.mat[i], surface, section);
  }
  assert.equal(edited.flapInfo.finish, "chrome");
});

test("design fields survive draft, stored livery and live resolver round-trips", () => {
  const hex = (c) => "#" + c.map((n) => Math.round(n * 255).toString(16).padStart(2, "0")).join("");
  const rgb = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255);
  const { ctx } = load({ rgbToHex: hex, hexToRgb: rgb });
  vm.runInContext(source("js/car/liveries.js") + source("js/car/custom-liveries.js"), ctx);
  const sheet = source("js/garage/setup-sheet.js");
  vm.runInContext(sheet.slice(sheet.indexOf("const LIV_DRAFT_COLORS"), sheet.indexOf("function csTabId")), ctx);
  const liv = { id: "test", name: "Ribbon", c1: [0, 0, 0], c2: [1, 1, 1], spineLogo: "segments",
    patternTint: [1, 0, 0], patternSecond: [0, 1, 0], patternPlacement: "wrap", patternSide: "left",
    patternWidth: "80", patternRepeat: "9", patternOffset: "-12", patternTaper: "40", patternOpacity: "60", patternRotation: "-37", patternStretch: "140", patternWeight: "180",
    coverFinish: "matte", wingFinish: "chrome", haloFinish: "gloss",
    ductFinish: "chrome", deflectorFinish: "satin", cockpitFinish: "matte", boardFinish: "gloss" };
  ctx.input = liv;
  const result = vm.runInContext('Object.assign({ id: input.id, c1: input.c1, c2: input.c2 }, livDraftTo(livDraftFrom(input, input.name), false))', ctx);
  for (const key of Object.keys(liv).filter((key) => key !== "name")) assert.deepEqual(plain(result[key]), liv[key], key);
  ctx.saved = result;
  const resolved = vm.runInContext('CustomLiveries.create({ store: {} }).pickLivery(saved)', ctx);
  for (const key of Object.keys(result)) assert.deepEqual(plain(resolved[key]), plain(result[key]), key);
  const details = ["ductFinish", "deflectorFinish", "cockpitFinish", "boardFinish"];
  ctx.input = Object.assign({}, liv, Object.fromEntries(details.map((key) => [key, "inherit"])));
  const sparse = vm.runInContext('livDraftTo(livDraftFrom(input, input.name), false)', ctx);
  const preview = vm.runInContext('livDraftTo(livDraftFrom(input, input.name), true)', ctx);
  for (const key of details) {
    assert.equal(Object.hasOwn(sparse, key), false, key + " inherit is absent in storage");
    assert.equal(preview[key], null, key + " preview explicitly clears a previous override");
  }
});

function editorFixture(host = () => ({})) {
  const dom = makeDom(), { ctx, D } = load({ document: dom.document });
  vm.runInContext(source("js/garage/livery-design-editor.js"), ctx, { filename: absSrc("js/garage/livery-design-editor.js") });
  const E = vm.runInContext("GarageLiveryDesignEditor", ctx), root = dom.document.createElement("div");
  const draft = { name: "Mine", c1: "#000000", c2: "#ffffff", spineLogo: "stripe", patternWidth: "70", patternRepeat: "6", patternOffset: "0", patternTaper: "20", patternOpacity: "100", patternPlacement: "crown", patternSide: "both" };
  const previews = [], scrollRoot = { scrollTop: 0 }; let editor;
  const trap = { throwNext: false };   // H2 (#10658): a host changed() that throws once
  const changed = (drag) => { if (trap.throwNext) { trap.throwNext = false; throw new Error("host changed() failed"); } editor?.changed(drag); previews.push(plain(draft)); };
  Object.assign(ctx, { d: draft, wrap: root, LIV_ROW_HINT: {}, applyPreview: changed });
  const sheet = source("js/garage/setup-sheet.js");
  loadDom(ctx);   // Dom.paintPressed (#9662): dom.js loads long before this module
  vm.runInContext(sheet.slice(sheet.indexOf("  const pillRow ="), sheet.indexOf('  pillRow("FINISH"')), ctx);
  const pillRow = vm.runInContext("pillRow", ctx);
  // mini-dom omits sibling accessors and insertBefore's move semantics.
  const appendChild = root.appendChild;
  root.appendChild = (node) => { if (node.parentNode === root) node.remove(); return appendChild(node); };
  const insertBefore = root.insertBefore;
  root.insertBefore = (node, before) => { if (node.parentNode === root) node.remove(); return insertBefore(node, before); };
  const bodyRow = dom.document.createElement("label"); root.appendChild(bodyRow);
  const spineRow = pillRow("SPINE TOP", "spineLogo", ["stripe", "tricolour", ...D.PATTERNS], "stripe");
  const nextRow = pillRow("COVER BIND", "coverBind", ["independent", "saddleWrap", "spineOnly"], "independent");
  pillRow("FIN HANDOFF", "finHandoff", ["match", "contrast", "hardCut"], "match");
  pillRow("FIN SHAPE", "finShape", ["standard", "none"], "standard");
  pillRow("HALO FINISH", "haloFinish", ["inherit", "gloss", "matte"], "inherit");
  pillRow("TAIL STYLE", "finStyle", ["team", "chevron", "none"], "team");
  Object.defineProperty(spineRow, "nextSibling", { get: () => root.children[root.children.indexOf(spineRow) + 1] });
  const nameRow = dom.document.createElement("label"); root.appendChild(nameRow);
  ctx.LiveryTex = { lum: texLum(), tailStyleOf: (id) => (id === "mclaren" ? "chevron" : "diag") };
  editor = E.attach(root, draft, { serialize: id => ({ id, name: draft.name }), flush() {}, changed, preview(value) { previews.push(plain(value)); },
    pillRow, spineRow, bodyRow, nameRow, teamId: "mclaren", scrollRoot, ...host(ctx) });
  const click = (text) => { const b = root.querySelectorAll("button").find((b) => b.textContent === text); assert.ok(b, text); assert.ok(!b.disabled, text + " enabled"); b.onclick(); };
  return { root, draft, editor, previews, click, spineRow, nextRow, bodyRow, nameRow, D, scrollRoot, trap, ctx };
}

test("a throw while UNDO restores does not freeze history: the next edit still records (#10658 H2)", () => {
  const { draft, click, trap } = editorFixture();
  click("CONTOUR LINES"); assert.equal(draft.spineLogo, "contours");
  trap.throwNext = true;
  assert.throws(() => click("UNDO"), /host changed\(\) failed/);
  assert.equal(draft.spineLogo, "stripe", "the undo restored the draft before the host threw");
  click("CONTOUR LINES"); assert.equal(draft.spineLogo, "contours");
  click("UNDO"); assert.equal(draft.spineLogo, "stripe", "the edit after the throw was recorded, so UNDO reverts it");
});

test("undo back to the original reads clean even when restore reorders keys (#11330 H7)", () => {
  const { draft, editor, click } = editorFixture();
  assert.equal(editor.dirty(), false);
  delete draft.c2; editor.changed(false);   // an optional key cleared: the entry lacks it
  assert.equal(editor.dirty(), true);
  click("UNDO");
  assert.equal(draft.c2, "#ffffff");
  assert.notEqual(Object.keys(draft).indexOf("c2"), 2, "restore re-added the key at the end (the reorder under test)");
  assert.equal(editor.dirty(), false, "same fields, different key order: not dirty");
});

test("existing SPINE TOP controls drive undo, palettes and pattern adjustments without duplicate menus", () => {
  const { root, draft, editor, previews, click, spineRow, nextRow, bodyRow, nameRow, D } = editorFixture();
  assert.equal(root.querySelectorAll("select, details").length, 0, "no parallel design, surface or preset menus");
  assert.equal(root.querySelectorAll('[data-liv-design-tools]').length, 0);
  assert.equal(spineRow.querySelectorAll("button").length, D.PATTERNS.length + 1, "all adjustable patterns share the existing SPINE TOP row");
  const rows = Array.from(root.children), width = root.querySelectorAll("input").find((input) => input.dataset.livField === "patternWidth");
  assert.ok(rows.indexOf(width.parentNode) > rows.indexOf(spineRow));
  assert.ok(rows.indexOf(width.parentNode) < rows.indexOf(nextRow), "adjustments stay after SPINE TOP and before cover-side controls");
  assert.equal(root.querySelectorAll("button").find((b) => b.textContent === "MIDNIGHT ELECTRIC").parentNode.parentNode.getAttribute("data-liv-section"), "COLOUR PALETTE");
  assert.equal(rows[rows.indexOf(nameRow) - 1].getAttribute("role"), "status");
  assert.equal(width.disabled, true, "legacy patterns retain their existing controls");
  click("CONTOUR LINES");
  assert.equal(draft.spineLogo, "contours"); assert.equal(width.disabled, false);
  click("UNDO"); assert.equal(draft.spineLogo, "stripe"); assert.equal(width.disabled, true);
  click("REDO"); assert.equal(draft.spineLogo, "contours");
  click("COMPARE ORIGINAL"); assert.equal(previews.at(-1).spineLogo, "stripe"); assert.equal(draft.spineLogo, "contours");
  click("SHOW EDITED"); assert.equal(previews.at(-1).spineLogo, "contours");
  click("COMPARE ORIGINAL"); draft.name = "Renamed"; editor.changed(true);
  assert.equal(previews.at(-1).spineLogo, "contours", "metadata edits also leave comparison with the edited preview");
  click("MIDNIGHT ELECTRIC"); const paletteColor = draft.c1;
  draft.c1 = "#010101"; editor.changed(); click("MIDNIGHT ELECTRIC");
  assert.equal(draft.c1, paletteColor, "same palette reapplies after manual edits");
  click("CHECKERED FLAG");
  const first = draft.patternTint, second = draft.patternSecond;
  click("SWAP COLOURS"); assert.equal(draft.patternTint, second); assert.equal(draft.patternSecond, first);
  click("UNDO"); assert.equal(draft.patternTint, first);
  width.value = "90"; width.oninput(); width.onchange(); click("WRAP"); click("LEFT");
  assert.equal(draft.patternSide, "left");
  click("RESET SETTINGS"); assert.equal(draft.patternWidth, "70"); assert.equal(draft.patternPlacement, "crown");
  click("UNDO"); assert.equal(draft.patternWidth, "90"); assert.equal(draft.patternPlacement, "wrap");
});


test("sparse pinstripes paint the visible crown and tail centreline", () => {
  const { D } = load(), { RecCtx } = loadCrests(), a = drawing(), ctx = new RecCtx();
  D.drawAtlas(ctx, { spineLogo: "pinstripes", patternRepeat: "2", patternWidth: "100", patternOffset: "0", patternTint: [1, 0, 0] }, a.regions, a.flank, a.each);
  for (const r of [a.regions.crest, a.regions.tail]) {
    assert.equal(paintAt(ctx.ops, r.x + r.w / 2, r.y + r.h / 2), "rgb(255,0,0)");
  }
});


test("integrated adjustments disable only controls unused by the current spine design", () => {
  const { root, click } = editorFixture();
  const repeat = root.querySelectorAll("input").find((input) => input.dataset.livField === "patternRepeat");
  const left = root.querySelectorAll("button").find((b) => b.textContent === "LEFT");
  click("GRADIENT"); assert.equal(repeat.disabled, true); assert.equal(left.disabled, true);
  click("WRAP"); assert.equal(left.disabled, false);
  click("HONEYCOMB"); assert.equal(repeat.disabled, false);
  click("STRIPE"); assert.equal(repeat.disabled, true); assert.equal(left.disabled, true);
  assert.ok(repeat.parentNode.title.includes("SPINE TOP"));
});


test("surface sections and spine families preserve one button per choice and label their scope", () => {
  const { root, spineRow, D } = editorFixture();
  const headings = root.querySelectorAll('[role="heading"]').map((el) => el.textContent);
  for (const title of ["BODY SHAPE & PAINT", "ENGINE COVER — SHAPE & PAINT", "SPINE TOP — ARTWORK & COLOURS", "WINGS", "TAIL FIN", "TEAM MARKS & NUMBERS", "COCKPIT & CAMERA"]) assert.ok(headings.includes(title), title);
  assert.equal(spineRow.getAttribute("data-liv-section"), "SPINE TOP — ARTWORK & COLOURS");
  assert.equal(spineRow.querySelector('[role="group"]').getAttribute("aria-label"), "SPINE TOP");
  assert.deepEqual(spineRow.querySelectorAll(".cs-liv-ed-sec").map((el) => el.textContent), ["MARKS & IDENTITY", "FIXED GRAPHICS", "ADJUSTABLE PATTERNS"]);
  const buttons = spineRow.querySelectorAll("button"), ids = buttons.map((b) => b.dataset.csPill);
  assert.equal(ids.length, D.PATTERNS.length + 1); assert.equal(new Set(ids).size, ids.length, "grouping moves original buttons without duplication");
  const swatches = root.querySelectorAll('.cs-liv-swatch');
  assert.equal(swatches.length, 9); assert.ok(swatches.every((swatch) => swatch.getAttribute("aria-hidden") === "true"));
});


test("neutral transform controls preserve existing paint and changed transforms register every surface", () => {
  const { D } = load();
  for (const spineLogo of D.PATTERNS) {
    const liv = { spineLogo, patternPlacement: "wrap" }, a = drawing(), b = drawing();
    D.drawAtlas(a.ctx, liv, a.regions, a.flank, a.each);
    D.drawAtlas(b.ctx, { ...liv, patternRotation: "0", patternStretch: "100", patternWeight: "100" }, b.regions, b.flank, b.each);
    assert.deepEqual(b.ops, a.ops, spineLogo + " default paint unchanged");
    assert.deepEqual(b.transforms, a.transforms);
  }
  const a = drawing();
  D.drawAtlas(a.ctx, { spineLogo: "waves", patternPlacement: "wrap", patternRotation: "90", patternStretch: "150" }, a.regions, a.flank, a.each);
  assert.equal(a.transforms.length, 8);
  const art = a.transforms.filter((_, i) => i % 2);
  for (const m of art) assert.deepEqual(m, art[0], "one artwork transform shared by crown, tail and flanks");
  const m = art[0];
  assert.ok(Math.abs(m[0]) < 1e-9); assert.equal(m[1], 1); assert.equal(m[2], -1.5);
  assert.ok(Math.abs(m[2] * 1.25 + m[4]) < 1e-9, "rotation keeps the centre of the design fixed");
});

test("new design controls support undo, redo, reset and meaningful line-weight availability", () => {
  const { root, draft, click } = editorFixture();
  const input = (key) => root.querySelectorAll("input").find((el) => el.dataset.livField === key);
  click("WAVE BANDS");
  for (const [key, value] of [["patternRotation", "35"], ["patternStretch", "150"], ["patternWeight", "175"]]) {
    const el = input(key); assert.equal(el.disabled, false); el.value = value; el.oninput(); el.onchange();
    assert.equal(draft[key], value); click("UNDO"); assert.notEqual(draft[key], value); click("REDO"); assert.equal(draft[key], value);
  }
  click("RESET SETTINGS"); assert.equal(draft.patternRotation, "0"); assert.equal(draft.patternStretch, "100"); assert.equal(draft.patternWeight, "100");
  click("UNDO"); assert.equal(draft.patternRotation, "35"); assert.equal(draft.patternWeight, "175");
  click("ANGULAR SHARDS"); assert.equal(input("patternWeight").disabled, true);
  click("CIRCUIT TRACES"); assert.equal(input("patternWeight").disabled, false);
});


// Livery editor audit 2026-10-18, D2/D8: a greyed control said why only in `title`, which a phone never shows.
test("a greyed control explains itself on screen, and the line goes when it comes back", async () => {
  const { root, click } = editorFixture();
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const width = root.querySelectorAll("input").find((input) => input.dataset.livField === "patternWidth").parentNode;
  const why = (row) => row.querySelectorAll("span").filter((el) => "livWhy" in el.dataset).map((el) => el.textContent);
  await settle();
  assert.equal(width.getAttribute("aria-disabled"), "true");
  assert.deepEqual(why(width), ["Choose an adjustable design in SPINE TOP"], "visible reason under the greyed slider");
  const slider = width.querySelectorAll("input")[0], line = width.querySelectorAll("span").find((el) => "livWhy" in el.dataset);
  assert.ok(line.id && slider.getAttribute("aria-describedby").split(" ").includes(line.id), "the slider is described by the reason line");
  assert.equal(line.getAttribute("aria-hidden"), "true", "read once, as the description, not again as label text");
  const design = root.querySelectorAll("button").find((b) => b.textContent === "SWAP COLOURS").parentNode.parentNode;
  assert.equal(design.getAttribute("aria-disabled"), "true", "SWAP / RESET grey as one row with the other pattern controls");
  click("CONTOUR LINES"); await settle();
  assert.deepEqual(why(width), [], "a live row carries no reason");
  assert.equal(slider.hasAttribute("aria-describedby"), false, "and its description goes with it");
  assert.equal(design.getAttribute("aria-disabled"), "false");
  assert.deepEqual(why(design), ["SWAP COLOURS — Needs a two-colour design in SPINE TOP"], "a live row names its one dead choice");
  click("CHECKERED FLAG"); await settle();
  assert.deepEqual(why(design), []);
});

// D5 / D6: choices that changed neither mesh nor atlas outside one design, measured; now greyed with their reason.
test("SPINE ONLY greys except on CAP and CONTRAST greys without a fin — and the painter agrees", async () => {
  const { root, draft, editor } = editorFixture();
  const pill = (id) => root.querySelectorAll("button").find((b) => b.dataset.csPill === id);
  assert.equal(pill("coverBind:spineOnly").disabled, true);
  assert.match(pill("coverBind:spineOnly").title, /CAP/);
  draft.spineLogo = "cap"; editor.changed();
  assert.equal(pill("coverBind:spineOnly").disabled, false);
  assert.equal(pill("coverBind:saddleWrap").disabled, false, "the other binds stay live");
  assert.equal(pill("finHandoff:contrast").disabled, false);
  draft.finShape = "none"; editor.changed();
  assert.equal(pill("finHandoff:contrast").disabled, true);
  assert.equal(pill("finHandoff:hardCut").disabled, false, "HARD CUT also stops the cover pattern at the tail, fin or not");
  // The rule against the rasterised atlas: SPINE ONLY differs from INDEPENDENT on CAP, and nowhere else.
  const A = loadAtlas(), ops = (team, liv) => JSON.stringify(A.paint(team, liv));
  for (const team of ["mclaren", "ferrari", "cadillac"]) {
    const t = A.Teams.LIST.find((x) => x.id === team), base = { id: "custom_1", c1: t.color, c2: t.color2, finShape: "none" };
    for (const top of A.LT.SPINE_LOGO_IDS) {
      const acts = ops(team, { ...base, spineLogo: top, coverBind: "spineOnly" }) !== ops(team, { ...base, spineLogo: top });
      assert.equal(acts, top === "cap", team + " " + top + ": SPINE ONLY " + (acts ? "acts" : "is inert"));
    }
    for (const side of A.LT.SPINE_SIDE_IDS)
      assert.equal(ops(team, { ...base, spineSide: side, coverBind: "spineOnly" }), ops(team, { ...base, spineSide: side }), team + " side " + side);
    for (const top of ["logo", "stripe", "checker"])
      assert.equal(ops(team, { ...base, spineLogo: top, finHandoff: "contrast" }), ops(team, { ...base, spineLogo: top }), team + " " + top + ": CONTRAST without a fin");
  }
});

// D3: HALO FINISH was 0 of 9 on every car. #2829 (#2796 1) made an explicit HALO FINISH land on the titanium too,
// so it is live for an unset or grey halo as well, and Car3D agrees on every cockpit.
test("HALO FINISH is live whatever the HALO colour — and Car3D agrees on every cockpit", async () => {
  const { root, draft, editor } = editorFixture();
  const row = root.querySelectorAll("button").find((b) => b.dataset.csPill === "haloFinish:matte").parentNode.parentNode;
  for (const [halo, live] of [["", true], ["#808085", true], ["#7a8a80", true], ["#e01080", true], ["#808f80", true], ["#80b080", true]]) {
    draft.halo = halo; editor.changed();
    assert.notEqual(row.getAttribute("aria-disabled"), String(live), halo || "unset");
  }
  const M = loadParts(), hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const cockpit = M.Parts.CATALOG.find((c) => c.id === "cockpit");
  for (const team of M.Teams.LIST.filter((t) => ["mclaren", "ferrari", "redbull"].includes(t.id))) {
    for (const opt of cockpit.options) {
      const parts = M.Parts.getVisualTiers({ cockpit: opt.id }, team);
      for (const [halo, live] of [["", true], ["#808085", true], ["#e01080", true], ["#80b080", true]]) {
        const liv = halo ? { halo: hex(halo) } : {};
        const mats = (f) => Array.from(M.Car3D.build(team.color, team.color2, { livery: { ...liv, haloFinish: f }, teamId: team.id, num: 4, parts, noWheels: true }).mat).join();
        assert.equal(mats("matte") !== mats("inherit"), live, team.id + " " + opt.id + " halo " + (halo || "unset"));
      }
    }
  }
});

// D7: TAIL STYLE TEAM paints one of the named motifs, so its twin looked like a dead pill.
test("TAIL STYLE TEAM names the motif it paints — and the atlas agrees for every team", () => {
  const { root } = editorFixture();
  assert.equal(root.querySelectorAll("button").find((b) => b.dataset.csPill === "finStyle:team").textContent, "TEAM · CHEVRON");
  const A = loadAtlas(), ops = (team, liv) => JSON.stringify(A.paint(team, liv));
  for (const t of A.Teams.LIST.filter((x) => !x.legends)) {
    const base = { id: "custom_1", c1: t.color, c2: t.color2, finShape: "standard" }, kind = A.LT.tailStyleOf(t.id);
    assert.ok(A.LT.TAIL_STYLE_IDS.includes(kind), t.id + ": " + kind + " is a pill");
    assert.equal(ops(t.id, { ...base, finStyle: kind }), ops(t.id, { ...base, finStyle: "team" }), t.id + ": TEAM paints " + kind);
  }
});

// D1: the editor previewed a draft as the team's own scheme (id "default", brand mark palette) and
// SAVE & FIT stored it under a custom id, so the marks changed colour the moment you saved.
test("a paint job started from the team's own scheme saves the marks the editor showed, on every team", () => {
  const A = loadAtlas(), sheet = source("js/garage/setup-sheet.js");
  const ctx = vm.createContext({ LiveryTex: A.LT, Liveries: A.Liveries, Math, Object, Array, String, Number, JSON, parseInt });
  vm.runInContext(source("js/career/save-migrate.js") + source("js/core/store.js").replace(/^const\b/gm, "var")
    + ";var hexToRgb = GameStore.hexToRgb, rgbToHex = GameStore.rgbToHex;", ctx, { filename: absSrc("js/core/store.js") });
  vm.runInContext(sheet.slice(sheet.indexOf("const LIV_DRAFT_COLORS"), sheet.indexOf("// WHAT EACH ROW ACTUALLY PAINTS")), ctx);
  vm.runInContext(sheet.slice(sheet.indexOf("function livDraftFrom("), sheet.indexOf("function csTabId(")), ctx);
  const run = (code) => vm.runInContext(code, ctx);
  const ops = (team, liv) => JSON.stringify(A.paint(team, liv));
  const livOf = (d, id) => run(`(d) => Object.assign({ id: ${JSON.stringify(id)}, c1: hexToRgb(d.c1), c2: hexToRgb(d.c2) }, livDraftTo(d, false))`)(d);
  assert.match(sheet, /id: "custom_draft"/, "the live preview resolves the draft under a custom id, as the save does");
  let sensitive = 0;
  for (const t of A.Teams.LIST.filter((x) => !x.legends && x.id !== "custom")) {
    const own = A.Liveries.forTeam(t)[0], shape = {};
    for (const k of ["finShape", "spineHeight", "spineLogo", "spineSide", "finStyle", "finBadge", "tcam", "coverVents"]) if (t.livery && t.livery[k]) shape[k] = t.livery[k];
    for (const [door, src] of [["copy", own], ["new", Object.assign({ c1: t.color, c2: t.color2 }, shape)]]) {
      const shown = ops(t.id, livOf(run("livDraftFrom")(src, "x"), "default"));   // what the old preview showed
      const saved = livOf(run("livDraftFromOwn")(src, "x", t.id), "custom_1");
      assert.equal(ops(t.id, saved), shown, t.id + " " + door + ": the saved marks are the previewed marks");
      if (ops(t.id, livOf(run("livDraftFrom")(src, "x"), "custom_1")) !== shown) sensitive++;
    }
  }
  assert.ok(sensitive >= 10, "without the seed the saved marks differ (" + sensitive + " doors), so this test can fail");
});

// Reorganization option B (orchestrator pick, 2026-10-18): one car area at a time.
test("car-area tabs: every control in exactly one area, advanced rows reachable, edits survive a tab switch", () => {
  const { root, draft, click, scrollRoot } = editorFixture();
  const tabs = root.querySelectorAll('[role="tab"]'), panes = root.querySelectorAll('[role="tabpanel"]');
  assert.ok(tabs.length >= 3 && tabs.length === panes.length, "one tab per area pane");
  assert.equal(root.querySelectorAll('[role="tablist"]').length, 1);
  assert.equal(panes.filter((p) => !p.hidden).length, 1, "one area shows at a time");
  assert.equal(tabs[0].textContent, "QUICK START");
  assert.equal(tabs[0].getAttribute("aria-selected"), "true");
  for (const [i, t] of tabs.entries()) assert.equal(t.getAttribute("aria-controls"), panes[i].id);
  // every setting control lives in exactly one pane
  const keyed = root.querySelectorAll("input, button").filter((c) => c.dataset.livField || c.dataset.csPill || c.dataset.csFinish);
  assert.ok(keyed.length > 40);
  for (const c of keyed) {
    let n = 0;
    for (const p of panes) if (p.contains(c)) n++;
    assert.equal(n, 1, (c.dataset.livField || c.dataset.csPill) + " is in exactly one area");
  }
  // UNDO and NAME are in QUICK START, not at the foot of seventy rows
  const quick = panes[0];
  assert.ok(quick.contains(root.querySelectorAll("button").find((b) => b.textContent === "UNDO")));
  // advanced rows sit under ADVANCED at the foot of their area and are reachable
  const width = root.querySelectorAll("input").find((el) => el.dataset.livField === "patternWidth");
  const pane = panes.find((p) => p.contains(width)), tab = tabs[panes.indexOf(pane)];
  const kids = pane.children, adv = kids.findIndex((k) => k.textContent === "ADVANCED");
  assert.ok(adv > 0 && kids.indexOf(width.parentNode) > adv, "pattern size is an ADVANCED row");
  assert.equal(pane.hidden, true);
  scrollRoot.scrollTop = 5157;
  tab.onclick();
  assert.equal(scrollRoot.scrollTop, 0, "another area's deep scroll must not hide the first controls");
  assert.equal(pane.hidden, false); assert.equal(quick.hidden, true);
  // a switch loses nothing
  click("CONTOUR LINES"); width.value = "40"; width.oninput(); width.onchange();
  tabs[0].onclick(); tab.onclick();
  assert.equal(draft.spineLogo, "contours"); assert.equal(draft.patternWidth, "40"); assert.equal(String(width.value), "40");
  // arrow keys move between tabs
  const list = root.querySelector('[role="tablist"]'), at = tabs.indexOf(tab);
  scrollRoot.scrollTop = 2251;
  list.onkeydown({ key: "ArrowRight", preventDefault() {} });
  assert.equal(scrollRoot.scrollTop, 0, "keyboard area changes also start at the top");
  assert.equal(tabs[(at + 1) % tabs.length].getAttribute("aria-selected"), "true");
  list.onkeydown({ key: "Home", altKey: true, preventDefault() { assert.fail("swallowed Alt+Home"); } });
  assert.equal(tabs[(at + 1) % tabs.length].getAttribute("aria-selected"), "true");
  list.onkeydown({ key: "Home", preventDefault() {} });
  assert.equal(tabs[0].getAttribute("aria-selected"), "true");
});

// The real camera callback and preset click of the sheet, over a stub orbit and the shell's own preset buttons.
function tabCamera() {
  const cam = { spin: true, az: 0.6, el: 0.2, dist: 8, pan: [0, 0, 0] }, asked = [], inspect = { end: null };
  const shell = source("index.html"), presets = { hero: 1, front: 2, side: 3, rear: 4, top: 5, wingFront: 6, wingRear: 7 };
  const host = (ctx) => {
    const sheet = source("js/garage/setup-sheet.js");
    ctx.G = { soundOn: true, setupCam: cam };
    ctx.GarageSurfaceInspection = { end: () => { inspect.end?.(); } };
    ctx.document.querySelector = (sel) => {
      const id = /data-cs-view="(\w+)"/.exec(sel)[1];
      assert.ok(presets[id] && shell.includes(`data-cs-view="${id}"`), id + " is a camera preset the shell has");
      return { click() { asked.push(id); Object.assign(cam, { spin: false, az: presets[id], el: 0.1, dist: 9, pan: [0, 0, 0] }); } };
    };
    ctx.surfaceControls = {};
    const code = sheet.slice(sheet.indexOf("const LIV_VIEW"), sheet.indexOf("function framePreset("));
    const view = /\bview: (livCamera\(d\)),/.exec(sheet)[1];   // the sheet's own argument to attach()
    return { view: vm.runInContext(`${code}${fnSource(sheet, "function framePreset(name) {")}\n${view}`, ctx, { filename: absSrc("js/garage/setup-sheet.js") }) };
  };
  return { cam, asked, inspect, host };
}

test("#16458 m2: a livery tab turns the camera to its area once, by tap and by key, and the draft is untouched", () => {
  const { asked, host } = tabCamera(), { root, draft, previews } = editorFixture(host);
  const tabs = root.querySelectorAll('[role="tab"]'), list = root.querySelector('[role="tablist"]');
  const key = (k) => list.onkeydown({ key: k, preventDefault() {} });
  assert.deepEqual(asked, ["hero"], "opening on QUICK START frames the whole car");
  const before = JSON.stringify(draft), seen = previews.length;
  const WANT = { "QUICK START": "hero", BODY: "side", "ENGINE COVER": "hero", WINGS: "wingRear", "TAIL FIN": "rear",
    "MARKS & NUMBERS": "hero", COCKPIT: "front", WHEELS: "side", "RUNNING GEAR": "side", HELMET: "front" };
  asked.length = 0;
  for (const t of tabs.slice(1)) t.onclick();
  assert.deepEqual(asked, tabs.slice(1).map((t) => WANT[t.textContent]), "one request per tap");
  asked.length = 0;
  tabs.at(-1).onclick(); assert.deepEqual(asked, [], "the tab you are on asks for nothing");
  key("Home"); key("ArrowRight"); key("ArrowLeft"); key("End");
  assert.deepEqual(asked, [tabs[0], tabs[1], tabs[0], tabs.at(-1)].map((t) => WANT[t.textContent]), "one request per key");
  assert.equal(JSON.stringify(draft), before); assert.equal(previews.length, seen, "no paint is previewed or changed");
});

test("#16458 m2: a camera the player moved stays put on a tab change; a timed INSPECT view does not count as moved", () => {
  for (const [what, move] of [["orbit", (c) => { c.az += 0.4; }], ["raise", (c) => { c.el += 0.1; }], ["zoom", (c) => { c.dist *= 0.8; }],
    ["pan", (c) => { c.pan[2] = 1; }], ["SPIN", (c) => { c.spin = true; }]]) {
    const { cam, asked, host } = tabCamera(), { root } = editorFixture(host), tabs = root.querySelectorAll('[role="tab"]');
    tabs[1].onclick(); asked.length = 0; move(cam);
    tabs[2].onclick(); tabs[1].onclick();
    assert.deepEqual(asked, [], what + " is the player's: no view request");
  }
  {   // a sheet rebuild attaches a second editor to the same draft
    const { cam, asked, host } = tabCamera(), { ctx } = editorFixture(host);
    cam.az += 0.4; asked.length = 0;
    vm.runInContext("livCamera(d)", ctx)("helmet"); assert.deepEqual(asked, [], "a rebuild keeps the player's camera");
    vm.runInContext("livCamera({})", ctx)("helmet"); assert.deepEqual(asked, ["front"], "a new draft is framed again");
  }
  const { cam, asked, inspect, host } = tabCamera(), { root } = editorFixture(host), tabs = root.querySelectorAll('[role="tab"]');
  const held = { ...cam }; cam.az = 5; inspect.end = () => Object.assign(cam, held);
  asked.length = 0; tabs[1].onclick();
  assert.equal(asked.length, 1, "the inspection ends, then the tab frames its area");
});

test("#16458 m2: PARTS and back to an open paint job frames its area, and the tabs still turn the camera", () => {
  const sheet = source("js/garage/setup-sheet.js");
  for (const creating of [true, false]) {
    const { asked, host } = tabCamera(), { ctx } = editorFixture(host);
    // the category switch rebuilds the sheet: an open draft attaches its editor again, on the remembered tab
    Object.assign(ctx, { csLivCreating: creating, $: () => null, store: { set() {} }, GameAudio: { uiTick() {} }, modelPane: null, CAT_VIEW: { model: "hero" },
      csPaneKeep: false, csActiveCat: "livery", swapCsPane: () => false, csTabId: (id) => id });
    ctx.document.getElementById = () => null;
    vm.runInContext(`${fnSource(sheet, "function activateCsCat(id, focus) {")}
      var tabTo; function buildSetup() { if (csActiveCat === "livery" && csLivCreating) { tabTo = livCamera(d); tabTo("wheels"); } }`, ctx, { filename: absSrc("js/garage/setup-sheet.js") });
    asked.length = 0;
    vm.runInContext('activateCsCat("model"); activateCsCat("livery")', ctx);
    assert.deepEqual(asked, ["hero", creating ? "side" : "front"], creating ? "WHEELS is framed again" : "the library still opens on FRONT");
    if (!creating) continue;
    vm.runInContext('tabTo("helmet")', ctx); assert.equal(asked.at(-1), "front", "and the next tab turns the camera");
  }
});

test("optional colour inheritance and palette selection stay accessible through clear, drag and restore", () => {
  const dom = makeDom(), draft = { nose: "#ff0000" };
  const ctx = vm.createContext({ document: dom.document, d: draft, LIV_ROW_HINT: {},
    palRows: [], deps: [{ ctl: [1] }], surfaceControls: null, flushLivPreview() {} });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/garage/livery-design-editor.js"), "utf8"), ctx, { filename: absSrc("js/garage/livery-design-editor.js") });
  const sheet = source("js/garage/setup-sheet.js");
  loadDom(ctx);   // Dom.paintPressed (#9662): dom.js loads long before this module
  vm.runInContext('const { attrIf, propIf } = GarageLiveryDesignEditor;\n'
    + 'let paletteKey = null; const paletteColours = () => new Map([["#ff0000","PRIMARY"], ["#00ff00","ACCENT"]]);'
    + fnSource(sheet, "const refreshPalettes = (drag, dragKey) => {")
    + ';\nfunction applyPreview(drag, key) { refreshPalettes(drag, key); }\n'
    + fnSource(sheet, "const colorRow = (label, key, allowNone) => {"), ctx);
  const row = vm.runInContext('colorRow("NOSE CAP", "nose", true)', ctx);
  const input = row.querySelector("input"), none = row.querySelector("button");
  const chips = () => row.querySelectorAll("button").filter((b) => b.dataset.csColour);
  vm.runInContext("refreshPalettes(false)", ctx);
  assert.equal(ctx.deps[0].ctl, null, "rebuilt chips drop the cached dep controls (#7756)");
  assert.equal(none.getAttribute("aria-pressed"), "false");
  assert.equal(chips().find((b) => b.dataset.csColour === "#ff0000").getAttribute("aria-pressed"), "true");
  none.onclick();
  assert.equal(draft.nose, "");
  assert.equal(none.getAttribute("aria-pressed"), "true");
  assert.equal(input.getAttribute("aria-description"), "Inherited colour");
  assert.ok(chips().every((b) => b.getAttribute("aria-pressed") === "false"));
  input.value = "#00ff00"; input.oninput();
  assert.equal(none.getAttribute("aria-pressed"), "false");
  assert.equal(input.getAttribute("aria-description"), "Custom colour #00ff00");
  assert.equal(chips().find((b) => b.dataset.csColour === "#00ff00").getAttribute("aria-pressed"), "true");
  draft.nose = ""; vm.runInContext("refreshPalettes(false)", ctx);
  assert.equal(none.getAttribute("aria-pressed"), "true", "history/restore also synchronizes the NONE state");
});

test("a colour drag tick moves at most two chip marks across 45 palette rows (#12477 R7)", () => {
  const dom = makeDom(), draft = {}, cols = ["#ff0000", "#00ff00", "#0000ff", "#ffff00"];
  for (let i = 0; i < 45; i++) draft["k" + i] = cols[i % cols.length];
  const ctx = vm.createContext({ document: dom.document, d: draft, LIV_ROW_HINT: {},
    palRows: [], deps: [], surfaceControls: null, flushLivPreview() {} });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/garage/livery-design-editor.js"), "utf8"), ctx, { filename: absSrc("js/garage/livery-design-editor.js") });
  const sheet = source("js/garage/setup-sheet.js");
  loadDom(ctx);
  ctx.COLS = cols;
  vm.runInContext('const { attrIf, propIf } = GarageLiveryDesignEditor;\n'
    + 'let paletteKey = null; const paletteColours = () => new Map(COLS.map((c) => [c, c]));'
    + fnSource(sheet, "const refreshPalettes = (drag, dragKey) => {")
    + ';\nfunction applyPreview(drag, key) { refreshPalettes(drag, key); }\n'
    + fnSource(sheet, "const colorRow = (label, key, allowNone) => {"), ctx, { filename: absSrc("js/garage/setup-sheet.js") });
  const rows = [];
  const colorRow = vm.runInContext("colorRow", ctx);
  for (let i = 0; i < 45; i++) rows.push(colorRow("ROW " + i, "k" + i, false));
  vm.runInContext("refreshPalettes(false)", ctx);
  const allChips = rows.flatMap((r) => r.querySelectorAll("button").filter((b) => b.dataset.csColour));
  assert.equal(allChips.length, 45 * cols.length);
  let toggles = 0;
  for (const chip of allChips) {
    const toggle = chip.classList.toggle.bind(chip.classList);
    chip.classList.toggle = (...a) => { toggles++; return toggle(...a); };
  }
  const state = () => allChips.map((b) => b.classList.contains("active") + ":" + b.getAttribute("aria-pressed")).join(",");
  const input = rows[0].querySelector("input");
  input.value = "#0000ff"; input.oninput();
  assert.ok(toggles <= 2, `one drag tick toggled ${toggles} chips`);
  toggles = 0;
  input.value = "#123456"; input.oninput();
  assert.ok(toggles <= 2, `an off-palette drag tick toggled ${toggles} chips`);
  input.value = "#00ff00"; input.oninput();
  const dragged = state();
  // The drag's end: what the full walk paints is what the drag left (today's final state).
  input.onchange();
  assert.equal(state(), dragged, "the drag left the same marks as the full walk");
  for (let i = 0; i < 45; i++) {
    const want = draft["k" + i];
    for (const b of rows[i].querySelectorAll("button").filter((x) => x.dataset.csColour))
      assert.equal(b.classList.contains("active"), b.dataset.csColour === want, `row ${i} ${b.dataset.csColour}`);
  }
});

test("a colour drag tick reads only the dragged row's chips, never the palette key (#13027 m1)", () => {
  const dom = makeDom(), draft = {}, cols = ["#ff0000", "#00ff00", "#0000ff", "#ffff00", "#ff00ff"];
  for (let i = 0; i < 30; i++) draft["k" + i] = cols[i % cols.length];
  const ctx = vm.createContext({ document: dom.document, d: draft, LIV_ROW_HINT: {},
    palRows: [], deps: [], surfaceControls: null, flushLivPreview() {} });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/garage/livery-design-editor.js"), "utf8"), ctx, { filename: absSrc("js/garage/livery-design-editor.js") });
  const sheet = source("js/garage/setup-sheet.js");
  loadDom(ctx);
  ctx.COLS = cols; ctx.keyBuilds = 0;
  vm.runInContext('const { attrIf, propIf } = GarageLiveryDesignEditor;\n'
    + 'let paletteKey = null; const paletteColours = () => { keyBuilds++; return new Map(COLS.map((c) => [c, c])); };'
    + fnSource(sheet, "const refreshPalettes = (drag, dragKey) => {")
    + ';\nfunction applyPreview(drag, key) { refreshPalettes(drag, key); }\n'
    + fnSource(sheet, "const colorRow = (label, key, allowNone) => {"), ctx, { filename: absSrc("js/garage/setup-sheet.js") });
  const colorRow = vm.runInContext("colorRow", ctx), rows = [];
  for (let i = 0; i < 30; i++) rows.push(colorRow("ROW " + i, "k" + i, false));
  vm.runInContext("refreshPalettes(false)", ctx);
  // Count every read of a chip's colour: the walk's one per-chip read.
  const chipsOf = (r) => r.querySelectorAll("button").filter((b) => b.dataset.csColour);
  let reads = 0;
  for (const r of rows) for (const chip of chipsOf(r)) {
    const hex = chip.dataset.csColour, ds = chip.dataset;
    Object.defineProperty(ds, "csColour", { get: () => { reads++; return hex; }, configurable: true });
  }
  const row = 7, input = rows[row].querySelector("input");
  const perRow = chipsOf(rows[row]).length;
  assert.equal(perRow, cols.length);
  ctx.keyBuilds = 0;
  for (const hex of ["#0000ff", "#123456", "#ff00ff"]) {
    reads = 0;
    input.value = hex; input.oninput();
    assert.equal(reads, perRow, `one drag tick read ${reads} chips; the dragged row has ${perRow} (all rows: ${perRow * rows.length})`);
    for (const b of chipsOf(rows[row])) assert.equal(b.classList.contains("active"), b.dataset.csColour === hex);
  }
  assert.equal(ctx.keyBuilds, 0, "a drag tick builds no palette key");
  input.onchange();
  assert.equal(ctx.keyBuilds, 1, "the change event rebuilds once");
});

test("needDeflectors runs appearanceParts once while the style fields stay put (#12477 R7)", () => {
  const sheet = source("js/garage/setup-sheet.js");
  const from = sheet.indexOf("let deflKey"), to = sheet.indexOf("const finArtLive");
  let calls = 0;
  const ctx = vm.createContext({ d: { wheelsShape: "fitted", c1: "#ff0000" }, wheelParts: { _visual: { wheels: { deflector: 1 } } },
    Car3D: { PART_STYLE_FIELDS: { wheelsShape: "wheels", aeroShape: "aero" },
      appearanceParts: (p, liv) => { calls++; return liv.wheelsShape === "bare" ? { _visual: {} } : p; } } });
  vm.runInContext(sheet.slice(from, to) + ";globalThis.needDeflectors = needDeflectors;", ctx, { filename: absSrc("js/garage/setup-sheet.js") });
  assert.equal(ctx.needDeflectors(), true);
  ctx.d.c1 = "#00ff00";
  assert.equal(ctx.needDeflectors(), true);
  assert.equal(calls, 1, "two ticks with the same parts ran appearanceParts twice");
  ctx.d.wheelsShape = "bare";
  assert.equal(ctx.needDeflectors(), false, "a style change is seen");
  assert.equal(calls, 2);
});

test("2026-motif designs: named, registered in their colour/line lists, and each paints distinct art", () => {
  const { D } = load();
  const motifs = ["keylineSplit", "halftone", "chevronStack", "gradBands", "slashBlock", "lineFade"];
  for (const id of motifs) {
    assert.ok(D.PATTERNS.includes(id), id); assert.ok(D.LABELS[id], id + " has an editor label");
  }
  for (const list of [D.SECOND_COLOR, D.LINE_PATTERNS]) for (const id of list) assert.ok(D.PATTERNS.includes(id), id);
  for (const id of ["keylineSplit", "chevronStack", "slashBlock"]) assert.ok(D.SECOND_COLOR.includes(id), id + " uses the second colour");
  const sigs = new Set();
  for (const id of motifs) {
    const a = drawing(), b = drawing(), liv = { spineLogo: id, c1: [0, 0, 0], c2: [1, 1, 1], accent: [1, 0, 0] };
    D.drawAtlas(a.ctx, liv, a.regions, a.flank, a.each); D.drawAtlas(b.ctx, liv, b.regions, b.flank, b.each);
    assert.deepEqual(a.ops, b.ops, id + " is deterministic");
    sigs.add(JSON.stringify(a.ops));
  }
  assert.equal(sigs.size, motifs.length, "no two motifs paint the same art");
  // the fades really fade: art toward the rear (larger z) is smaller than at the front
  // (Was filtered on id === "lineFade" behind `if (rects.length)`: halftone asserted nothing.)
  const monotone = (pairs, what) => {
    assert.ok(pairs.length > 3, what + ": painted something (" + pairs.length + ")");
    const byZ = pairs.slice().sort((p, q) => p[0] - q[0]);
    for (let i = 1; i < byZ.length; i++) assert.ok(byZ[i][1] <= byZ[i - 1][1] + 1e-9, what + ` grows toward the rear at z ${byZ[i][0]}`);
    assert.ok(byZ[0][1] > byZ.at(-1)[1], what + " ends smaller than it starts");
  };
  {
    const a = drawing(); D.drawAtlas(a.ctx, { spineLogo: "lineFade" }, a.regions, a.flank, a.each);
    monotone(a.ops.filter((p) => p.length === 4 && p[0] === -1.2 && p[2] === 2.4).map((p) => [p[1], p[3]]), "lineFade bar thickness");
  }
  {
    // A halftone dot is moveTo(x + r, z), seven lineTo round the octagon, then fill.
    const a = drawing(); D.drawAtlas(a.ctx, { spineLogo: "halftone" }, a.regions, a.flank, a.each);
    const dots = [];
    for (let i = 0; i + 8 < a.ops.length; i++) {
      const run = a.ops.slice(i, i + 9);
      if (run.slice(0, 8).every((p) => p.length === 2) && run[8].length === 1) {
        dots.push([run[0][1], (run[0][0] - run[4][0]) / 2]);
        i += 8;
      }
    }
    monotone(dots, "halftone dot radius");
  }
});

test("classic paint layouts: named, two-colour, deterministic, and each paints distinct art", () => {
  const { D } = load();
  const layouts = ["tartanBand", "borderedStripe", "tricolour", "spearhead", "deckSplit"];
  const sigs = new Set();
  for (const id of layouts) {
    assert.ok(D.PATTERNS.includes(id), id); assert.ok(D.LABELS[id], id + " has an editor label");
    assert.ok(D.SECOND_COLOR.includes(id), id + " uses the second colour");
    const a = drawing(), b = drawing(), liv = { spineLogo: id, c1: [0, 0, 0], c2: [1, 1, 1], accent: [1, 0, 0], patternPlacement: "wrap" };
    assert.equal(D.drawAtlas(a.ctx, liv, a.regions, a.flank, a.each), true, id + " paints");
    D.drawAtlas(b.ctx, liv, b.regions, b.flank, b.each);
    assert.deepEqual(a.ops, b.ops, id + " is deterministic");
    assert.ok(a.ops.length > 3, id + " painted something");
    sigs.add(JSON.stringify(a.ops));
  }
  assert.equal(sigs.size, layouts.length, "no two layouts paint the same art");
});

// D5 round 3: a slider or pill the editor shows must change the paint, and one it greys must not.
test("REPEATS, LINE WEIGHT and KEYLINE are live exactly where the editor offers them", () => {
  const { D } = load();
  const paintOps = (liv) => {
    const a = drawing(), stroke = a.ctx.stroke;
    a.ctx.stroke = function () { a.ops.push([this.lineWidth]); return stroke.call(this); };
    D.drawAtlas(a.ctx, liv, a.regions, a.flank, a.each); return JSON.stringify(a.ops);
  };
  const inks = (liv) => {
    const a = drawing(), seen = [];
    for (const m of ["fill", "fillRect", "stroke"]) { const f = a.ctx[m]; a.ctx[m] = function (...p) { seen.push(m === "stroke" ? this.strokeStyle : this.fillStyle); return f.apply(this, p); }; }
    D.drawAtlas(a.ctx, liv, a.regions, a.flank, a.each); return JSON.stringify(seen);
  };
  const base = { c1: [0, 0, 0], c2: [1, 1, 1], accent: [1, 0, 0], patternTint: [0, 0, 1], patternSecond: [0, 1, 0] };
  for (const id of D.PATTERNS) {
    const liv = { ...base, spineLogo: id };
    const repeats = paintOps({ ...liv, patternRepeat: "3" }) !== paintOps({ ...liv, patternRepeat: "10" });
    assert.equal(repeats, !D.NO_REPEAT.includes(id), id + (repeats ? " uses REPEATS, so it must not be greyed" : " ignores REPEATS, so NO_REPEAT must list it"));
    if (D.LINE_PATTERNS.includes(id)) assert.ok(paintOps({ ...liv, patternWeight: "40" }) !== paintOps({ ...liv, patternWeight: "180" }), id + " LINE WEIGHT");
    const keyed = D.KEY_SLOTS.some((k) => inks({ ...liv, patternKey: k }) !== inks({ ...liv, patternKey: "auto" }));
    assert.equal(keyed, D.KEY_PATTERNS.includes(id), id + " KEYLINE");
  }
  for (const id of ["tartanBand", "borderedStripe", "spearhead", "deckSplit"]) assert.ok(D.LINE_PATTERNS.includes(id), id);
  for (const id of D.KEY_PATTERNS) assert.ok(inks({ ...base, spineLogo: id }) === inks({ ...base, spineLogo: id, patternKey: "auto" }), id + " AUTO is today's paint");
  // tricolour's middle band is the 2ND BAND colour when one is chosen
  assert.ok(inks({ ...base, spineLogo: "tricolour", bandTint2: [1, 1, 0] }) !== inks({ ...base, spineLogo: "tricolour" }), "tricolour 2ND BAND");
});

test("editor greys REPEATS / LINE WEIGHT / KEYLINE per layout", () => {
  const { root, click } = editorFixture();
  const input = (key) => root.querySelectorAll("input").find((el) => el.dataset.livField === key);
  const key = root.querySelectorAll("button").find((b) => b.dataset.csPill === "patternKey:accent");
  assert.ok(key, "KEYLINE row exists");
  for (const [label, repeat, weight, keyline] of [["TARTAN BAND", false, false, false], ["BORDERED STRIPE", true, false, false],
    ["TRICOLOUR SWEEP", true, true, false], ["SPEARHEAD", true, false, false], ["DECK SPLIT", true, false, false], ["HONEYCOMB", false, false, true]]) {
    click(label);
    assert.equal(input("patternRepeat").disabled, repeat, label + " REPEATS");
    assert.equal(input("patternWeight").disabled, weight, label + " LINE WEIGHT");
    assert.equal(key.disabled, keyline, label + " KEYLINE");
  }
});

// One resolved object per live draft (B·H13): setup-sheet replaces livDraftOverride on every effective
// edit, so the resolver keys on its identity and identity memos downstream (CarWheels.tints) can hit.
test("a live draft resolves to the same object until the draft is replaced", () => {
  const { ctx } = load({ rgbToHex: () => "#000000", hexToRgb: () => [0, 0, 0] });
  for (const f of ["js/car/liveries.js", "js/car/custom-liveries.js"]) vm.runInContext(source(f), ctx, { filename: absSrc(f) });
  const r = vm.runInContext(`(() => {
    const L = CustomLiveries.create({ store: { get: () => null, rev: 1 } }), team = { id: "ferrari", color: [1, 0, 0], color2: [1, 1, 1] };
    L.livDraftOverride = { teamId: "ferrari", liv: { id: "d", c1: [0, 0, 1], c2: [1, 1, 1] } };
    const a = L.resolveLivery(team), b = L.resolveLivery(team);
    L.livDraftOverride = { teamId: "ferrari", liv: { id: "d", c1: [0, 1, 0], c2: [1, 1, 1] } };
    const c = L.resolveLivery(team);
    return { same: a === b, changed: a !== c, c1: c.c1.join(",") };
  })()`, ctx);
  assert.equal(r.same, true, "same draft object: same resolved livery");
  assert.equal(r.changed, true, "a replaced draft resolves afresh");
  assert.equal(r.c1, "0,1,0");
});


// B·H30 (docs/notes/LIVE-DEBUGGER-GARAGE-2026-10-21.md): a dragged colour picker runs the editor's
// sync at the input rate. Every DOM write queues a MutationRecord even when the value is unchanged,
// and AriaState / ScrollFade / SettingDeps observe #carsetup, so a no-op write re-walked or
// re-measured the sheet per drag step (CPU x4, 844x390: ~22 ms per input event). A drag step that
// changes only a colour must not write one attribute, text, title, disabled or hidden.
test("a colour drag step writes nothing the editor already shows", async () => {
  const { root, draft, editor, click } = editorFixture();
  click("CONTOUR LINES");   // pattern rows, readouts and reasons all live
  await Promise.resolve(); await Promise.resolve();
  const writes = [];
  const walk = (el) => { const out = [el]; for (const c of el.children) out.push(...walk(c)); return out; };
  for (const el of walk(root)) {
    const set = el.setAttribute, rm = el.removeAttribute;
    el.setAttribute = (k, v) => { writes.push(k); return set(k, v); };
    el.removeAttribute = (k) => { writes.push("-" + k); return rm(k); };
    for (const k of ["textContent", "title", "disabled", "hidden"]) {
      let v = el[k];
      Object.defineProperty(el, k, { get: () => v, set: (x) => { writes.push(k + " " + (el.textContent || el.tagName)); v = x; }, configurable: true });
    }
  }
  for (const hex of ["#102030", "#405060", "#708090"]) {
    draft.c1 = hex; editor.changed(true);
    await Promise.resolve(); await Promise.resolve();   // explain() runs a microtask later
  }
  assert.deepEqual(writes, [], "no DOM write on a colour-only drag step");
});

test("write-on-change performs no setAttribute or assignment when the value is unchanged", () => {
  const ctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/garage/livery-design-editor.js"), "utf8"), ctx, { filename: absSrc("js/garage/livery-design-editor.js") });
  const { attrIf, propIf } = vm.runInContext("GarageLiveryDesignEditor", ctx);
  let sets = 0;
  const el = {
    attrs: { "aria-pressed": "false" },
    getAttribute(k) { return this.attrs[k]; },
    setAttribute(k, v) { sets++; this.attrs[k] = v; },
  };
  attrIf(el, "aria-pressed", "false");
  assert.equal(sets, 0, "unchanged attribute");
  attrIf(el, "aria-pressed", "true");
  assert.equal(sets, 1, "changed attribute");
  let assigns = 0;
  const box = { _disabled: false };
  Object.defineProperty(box, "disabled", {
    get() { return this._disabled; },
    set(v) { assigns++; this._disabled = v; },
  });
  propIf(box, "disabled", false);
  assert.equal(assigns, 0, "unchanged property");
  propIf(box, "disabled", true);
  assert.equal(assigns, 1, "changed property");
});

test("SWAP COLOURS on an unset-tint floor design keeps the design off the body colour (#6864 H1)", () => {
  for (const kind of ["lightning", "twoTone", "keylineSplit"]) {
    const { draft, click, D, editor } = editorFixture();
    draft.spineLogo = kind; editor.changed();
    const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
    const liv = () => ({ c1: rgb(draft.c1), c2: rgb(draft.c2), patternTint: draft.patternTint ? rgb(draft.patternTint) : null, patternSecond: draft.patternSecond ? rgb(draft.patternSecond) : null });
    const before = D.designPair(liv(), kind);
    click("SWAP COLOURS");
    const after = D.designPair(liv(), kind);
    assert.deepEqual(plain(after.primary), plain(before.secondary), kind + " primary is the old secondary");
    assert.deepEqual(plain(after.secondary), plain(before.primary), kind + " secondary is the old primary");
  }
});

// THE ONE sRGB LUMINANCE (#9201 row 9, Gardener #9195). livery-design's lumArr (array guard, 0..1
// clamp, numeric coercion) and liverytex's lum (0.04045 knee, Rec.709 weights) must agree, and
// both must match the reference formula below. Read by source so the pin holds before and after
// lumArr becomes a guard over LiveryTex.lum; LiveryTex.contrast pins the live module's lum.
test("lumArr and LiveryTex lum are one sRGB relative luminance (50 colours, out-of-range, malformed)", () => {
  const tex = source("js/car/liverytex.js");
  const ctx = vm.createContext({ Math, Array, Number });
  vm.runInContext(fnSource(tex, "function lin(u) {") + "\n" + fnSource(tex, "function lum(c) {")
    + "\nvar LiveryTex = { lum };\n" + fnSource(source("js/car/livery-design.js"), "function lumArr(c) {"), ctx,
    { filename: absSrc("js/car/livery-design.js") });
  const lumArr = vm.runInContext("lumArr", ctx), lum = vm.runInContext("lum", ctx);
  const ref = (c) => {
    const f = (v) => { v = Math.max(0, Math.min(1, +v)); return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  };
  let seed = 9201;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const { LT } = loadAtlas(), white = [1, 1, 1];
  for (let i = 0; i < 50; i++) {
    const c = [rnd(), rnd(), rnd()];
    assert.equal(lumArr(c), ref(c), "lumArr " + c);
    assert.equal(lum(c), ref(c), "lum " + c);
    assert.equal(LT.contrast(c, white), 1.05 / (ref(c) + 0.05), "LiveryTex.contrast " + c);
  }
  for (const c of [[2, -1, 0.5], [-0.2, 1.4, 3], [1e9, -1e9, 0], ["0.5", "1", "0"], [0.2, 0.4, 0.6, 9]])
    assert.equal(lumArr(c), ref(c), "clamped " + JSON.stringify(c));
  assert.equal(lumArr([1, 1, 1]), 1);
  assert.equal(lumArr([0, 0, 0]), 0);
  for (const bad of [null, undefined, "#ffffff", 0.5, {}, [], [0.1, 0.2]]) assert.equal(lumArr(bad), null, JSON.stringify(bad));
});

// #13030: sync() disabled pattern-row controls by re-querying every button and input on each tick.
test("pattern row controls are cached across drag syncs (#13030)", () => {
  const { root, editor, click } = editorFixture();
  const rows = Array.from(root.querySelectorAll(".tune-row, .cs-liv-ed-row"));
  const ctlScans = new Map();
  for (const row of rows) {
    const all = row.querySelectorAll.bind(row);
    row.querySelectorAll = (sel) => {
      if (sel === "button, input") ctlScans.set(row, (ctlScans.get(row) || 0) + 1);
      return all(sel);
    };
  }
  for (let i = 0; i < 5; i++) editor.changed(true);
  for (const row of rows) assert.ok((ctlScans.get(row) || 0) <= 1, "at most one control listing per row across five drag syncs");
  const repeat = root.querySelectorAll("input").find((input) => input.dataset.livField === "patternRepeat");
  const left = root.querySelectorAll("button").find((b) => b.textContent === "LEFT");
  click("GRADIENT"); assert.equal(repeat.disabled, true); assert.equal(left.disabled, true);
  click("WRAP"); assert.equal(left.disabled, false);
  click("HONEYCOMB"); assert.equal(repeat.disabled, false);
  click("STRIPE"); assert.equal(repeat.disabled, true); assert.equal(left.disabled, true);
});

// #10710 H3: every slider input tick queued its own explain(), which re-queries every row and its buttons. A drag now
// explains once a frame; the committing change still explains on the next microtask.
test("a slider drag explains the rows once a frame, not once per input tick (#10710 H3)", async () => {
  const { root, ctx } = editorFixture();
  const settle = () => new Promise((r) => setTimeout(r, 0));
  await settle();
  const frames = [];
  ctx.requestAnimationFrame = (fn) => { frames.push(fn); return frames.length; };
  let scans = 0;
  const all = root.querySelectorAll.bind(root);
  root.querySelectorAll = (sel) => { if (sel === ".cs-liv-ed-row, .tune-row") scans++; return all(sel); };
  const slider = root.querySelectorAll("input").find((el) => el.dataset.livField === "patternOpacity");
  for (let v = 90; v > 40; v -= 5) { slider.value = String(v); slider.oninput(); await settle(); }   // ten ticks, ten tasks
  assert.deepEqual([scans, frames.length], [0, 1], "ten drag ticks queue one frame and scan nothing yet");
  frames.splice(0).forEach((fn) => fn());
  assert.equal(scans, 1, "one explain for the frame");
  slider.onchange(); await settle();
  assert.deepEqual([scans, frames.length], [2, 0], "the committing change explains on the microtask");
  slider.value = "30"; slider.oninput(); slider.onchange(); await settle();
  assert.equal(scans, 3, "a commit before the drag's frame fires (a hidden tab) still explains on the microtask");
});

test("numeric pattern fields pass through value(), so a stored 0 taper stays 0 (#11368)", () => {
  const { D } = load();
  assert.equal(D.value({ patternTaper: 0 }, "patternTaper"), 0);
  assert.equal(D.value({ patternWidth: 40 }, "patternWidth"), 40);
  assert.equal(D.value({ patternWidth: "40" }, "patternWidth"), 40, "editor strings still parse");
  assert.equal(D.value({ patternWidth: NaN }, "patternWidth"), D.value({}, "patternWidth"), "non-finite → default");
});

// #12522 review: the SHARE CODE block's own chip helper shadowed the module-level mk(), so the row's mk() call hit the
// TDZ and the TEAM & DRIVER options build threw whenever ShareCode loaded.
test("the SHARE CODE block builds its row with ShareCode loaded (#12522)", () => {
  const sheet = source("js/garage/setup-sheet.js");
  const from = sheet.indexOf('if (typeof ShareCode !== "undefined" && ShareCode.encode)');
  const to = sheet.indexOf("// BACK stays only when DONE");
  assert.ok(from > 0 && to > from, "share block found");
  const mkDef = sheet.slice(sheet.indexOf("const mk = (t, c) =>"), sheet.indexOf("\n", sheet.indexOf("const mk = (t, c) =>")));
  assert.match(mkDef, /^const mk = \(t, c\) =>/);
  const dom = makeDom(), opts = dom.document.createElement("div");
  const ctx = vm.createContext({
    document: dom.document, ShareCode: { encode: () => ({ ok: false }) }, Teams: { LIST: [{ id: "t1" }] }, G: { teamIdx: 0 },
    csLabel: (t) => { const e = dom.document.createElement("div"); e.textContent = t; return e; }, opts,
  });
  vm.runInContext(`${mkDef}\nfunction share(optsEl) {\n${sheet.slice(from, to)}\nshare(opts);`, ctx,
    { filename: absSrc("js/garage/setup-sheet.js") });
  const row = opts.children.find((e) => e.id === "cs-share-code-row");
  assert.ok(row, "#cs-share-code-row built");
  assert.deepEqual(row.children.map((b) => b.id), ["cs-share-setup", "cs-share-livery"]);
});

// #14418: a refused copy used to write the code into the chip, where it cannot be selected.
function shareCodeRow(extra) {
  const sheet = source("js/garage/setup-sheet.js"), line = "const mk = (t, c) =>";
  const from = sheet.indexOf('if (typeof ShareCode !== "undefined" && ShareCode.encode)');
  const block = sheet.slice(from, sheet.indexOf("// BACK stays only when DONE"));
  const mkDef = sheet.slice(sheet.indexOf(line), sheet.indexOf("\n", sheet.indexOf(line)));
  const dom = makeDom(), opts = dom.document.createElement("div");
  const ctx = vm.createContext({
    document: dom.document, Teams: { LIST: [{ id: "t1" }] }, G: { teamIdx: 0 }, opts,
    csLabel: () => dom.document.createElement("div"), SetupTune: { get: () => ({}) },
    getLiveryId: () => "liv", getCustomLiveries: () => [], ...extra,
  });
  vm.runInContext(`${mkDef}\nfunction share(optsEl) {\n${block}\nshare(opts);`, ctx, { filename: absSrc("js/garage/setup-sheet.js") });
  const row = opts.children.find((e) => e.id === "cs-share-code-row");
  for (const b of [...row.children]) Object.defineProperty(b, "nextSibling", { get: () => row.children[row.children.indexOf(b) + 1] || null });   // mini-dom has none
  return { ctx, row, lines: () => row.children.filter((c) => "copyRefused" in c.dataset) };
}

test("a refused COPY SETUP / LIVERY CODE keeps the label and shows the code in a selectable line (#14418)", async () => {
  const tick = () => new Promise((r) => setTimeout(r, 0));
  for (const refuse of [async () => false, async () => { throw new Error("denied"); }]) {
    let write = refuse, loads = 0, encodes = true;
    const h = shareCodeRow({
      ShareCode: { encode: (kind) => encodes ? { ok: true, code: "APX." + kind } : { ok: false } },
      ApexClipboard: { write: (t) => write(t) },
      GameResults: { ensureLoaded: async () => {   // the results bundle is not in yet on a first garage visit
        if (!loads++) vm.runInContext(source("js/ui/ghost-challenge-card.js"), h.ctx, { filename: absSrc("js/ui/ghost-challenge-card.js") });
        return true;
      } },
    });
    for (const [id, label, code] of [["cs-share-setup", "COPY SETUP CODE", "APX.setup"], ["cs-share-livery", "COPY LIVERY CODE", "APX.livery"]]) {
      const btn = h.row.children.find((b) => b.id === id);
      const tap = async () => { btn.onclick(); await tick(); };
      write = refuse; encodes = true;
      await tap(); await tap();
      assert.equal(btn.textContent, label, id);
      assert.deepEqual(h.lines().map((l) => l.textContent), [code], id + ": one line with the whole code");
      assert.equal(h.row.children[h.row.children.indexOf(btn) + 1], h.lines()[0], id + ": right after its chip");
      encodes = false; await tap();
      assert.deepEqual([btn.textContent, h.lines().length], ["UNAVAILABLE", 0], id + ": no stale code");
      encodes = true; await tap();
      write = async () => true; await tap();
      assert.deepEqual([btn.textContent, h.lines().length], ["COPIED", 0], id);
    }
  }
});

test("SHARE CODE before the results bundle: a good copy loads nothing, a failed load never puts the code in the chip (#14418)", async () => {
  let ok = true, loads = 0;
  const h = shareCodeRow({ ShareCode: { encode: () => ({ ok: true, code: "APX.code" }) }, ApexClipboard: { write: async () => ok },
    GameResults: { ensureLoaded: async () => { loads++; return false; } } });
  const btn = h.row.children[0], tap = async () => { btn.onclick(); await new Promise((r) => setTimeout(r, 0)); };
  await tap();
  assert.deepEqual([btn.textContent, loads], ["COPIED", 0]);
  ok = false;
  await tap();
  assert.deepEqual([btn.textContent, loads], ["UNAVAILABLE", 1]);
});

// #13596: SHARE DESIGN CARD sits in the QUICK START pane (the tab pass drops REVIEW & SAVE
// extras left outside a pane) and its tap builds the design card from the live draft.
test("SHARE DESIGN CARD survives the tab pass and builds the card from the draft", async () => {
  const { root, draft, ctx } = editorFixture();
  const chip = root.querySelectorAll("button").find((b) => b.id === "cs-liv-design-card");
  assert.ok(chip, "the chip is built");
  let node = chip;
  while (node && node.id !== "cs-liv-pane-quick") node = node.parentNode;
  assert.ok(node, "the chip lives in the QUICK START pane");
  const seen = [];
  Object.assign(ctx, {
    Teams: { LIST: [{ id: "mclaren", name: "Papaya" }] },
    ShareCode: { encode: (kind, p) => ({ ok: kind === "livery", code: "APXL1.p.abc", url: "https://x.test/#share=APXL1.p.abc", p }) },
    ShareCardData: { designOf: (team, liv, code) => ({ team: team.name, name: liv.name, code }), fromDesign: (d, o) => ({ d, o }) },
    GameResults: { ensureLoaded: () => Promise.resolve(true) },
    ShareCardChips: { preview: (build, name, text) => { seen.push({ model: build(), name: name(), text: text() }); } },
  });
  draft.name = "Late Name";
  chip.onclick();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(seen.length, 1);
  assert.deepEqual(plain(seen[0].model), { d: { team: "Papaya", name: "Late Name", code: "APXL1.p.abc" }, o: { link: "https://x.test/#share=APXL1.p.abc" } });
  assert.equal(seen[0].name, "livery-Late Name", "the file name reads the draft at tap time");
  assert.equal(seen[0].text, "My APEX 26 livery, remix it: APXL1.p.abc", "the share text carries the whole code");
});

// #13596 review: a results bundle that fails to load (ensureLoaded resolves false) or a
// preview that throws says so on screen, and a second tap mid-sheet opens no second sheet.
test("SHARE DESIGN CARD reports a failed load or preview, one sheet at a time", async () => {
  const { root, ctx } = editorFixture();
  const chip = root.querySelectorAll("button").find((b) => b.id === "cs-liv-design-card");
  const status = root.querySelectorAll("[role=status]")[0];
  const tick = () => new Promise((r) => setTimeout(r, 0));
  let opened = 0, close = null;
  Object.assign(ctx, {
    Teams: { LIST: [] }, ShareCode: { encode: () => ({ ok: false }) },
    ShareCardData: { designOf: () => ({}), fromDesign: () => ({}) },
    GameResults: { ensureLoaded: () => Promise.resolve(false) },
    ShareCardChips: { preview: () => { opened++; return new Promise((r) => { close = r; }); } },
  });
  chip.onclick(); await tick();
  assert.equal(opened, 0);
  assert.equal(status.textContent, "Design card unavailable on this device.");
  status.textContent = "";
  ctx.GameResults = { ensureLoaded: () => Promise.resolve(true) };
  chip.onclick(); chip.onclick(); await tick();
  assert.equal(opened, 1, "a second tap while the sheet is open is ignored");
  close(); await tick();
  ctx.ShareCardChips = { preview: () => { throw new Error("boom"); } };
  chip.onclick(); await tick();
  assert.equal(status.textContent, "Design card unavailable on this device.");
});

test("#16098 D4: the shared card prints each finish by the name the editor gives it", async () => {
  const { root, draft, ctx } = editorFixture(), { CarMaterials } = loadParts();
  const chip = root.querySelectorAll("button").find((b) => b.id === "cs-liv-design-card"), label = vm.runInContext("GarageLiveryDesignEditor", ctx).label;
  vm.runInContext(source("js/share/share-card-data.js"), ctx, { filename: absSrc("js/share/share-card-data.js") });
  let model = null;
  Object.assign(ctx, {
    Teams: { LIST: [{ id: "mclaren", name: "Papaya" }] }, ShareCode: { encode: () => ({ ok: false }) },
    GameResults: { ensureLoaded: () => Promise.resolve(true) }, ShareCardChips: { preview: (build) => { model = build(); } },
  });
  const finishes = ["gloss", ...Object.keys(CarMaterials.FINISH_SURFACE)];
  assert.ok(finishes.length > 30, "the whole FINISH row");
  for (const id of finishes) {
    draft.finish = id;
    chip.onclick();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(model.rows.find((r) => r.name === "FINISH").value, label(id).toUpperCase(), id);
    assert.equal(draft.finish, id, "the draft keeps the id");
  }
  draft.finish = "goldplate"; chip.onclick();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(model.visual.finish, "GOLD PLATE");
});

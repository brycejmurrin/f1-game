/* FLYBY SHOT EDITOR — the half that is data, not pixels.
 *
 * js/camera/flyby-panel.js is a DOM panel, and nothing here boots one: the
 * framing it authors can only be judged by looking, and this container has no
 * GPU. What IS checkable without a browser is the list algebra underneath —
 * add / duplicate / delete / reorder — and the validator that stands between a
 * pasted blob and js/camera/flyby-seq.js's shipped DEFAULT.
 *
 * That validator is the one worth a test. tools/gen/bake-flyby.mjs does a FULL
 * REPLACE of the DEFAULT array, so every rule it fails to enforce is a way to
 * delete the shipped sequence by pasting the wrong thing — which is exactly how
 * the lighting tuner's bake earned its own name interlock (see that tool's
 * header). The cases below are the four that cost something: a good blob, a
 * DELTA-named one, an unknown anchor, and durations that do not sum to 1.
 *
 * Run: node --test tests/unit/flyby-panel.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { parseBlob, readBlob, blobName, validateShots as bakeValidate, shotErrors as bakeShotErrors, FOV as bakeFov, bake, render, DEFAULT_RE, parseLiteral, EXTRA_KEYS as bakeExtraKeys }
  from "../../tools/gen/bake-flyby.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";

const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

test("selecting a flyby shot retains focus and names its panel after the selected tab", () => {
  const { document, byId } = makeDom();
  const sb = { document, FlybyPanel: FP, FlybySeq: { DEFAULT: goodList() }, Log: { info() {} } };
  loadDom(sb);   // Dom.rovingStep (#9550): dom.js loads long before the editor
  const editor = vm.runInNewContext(read("js/camera/flyby-editor.js") + "\nFlybyEditor", sb, { filename: absSrc("js/camera/flyby-editor.js") });
  const rail = byId("fb-shots"), panel = byId("fb-rows");
  // The mini DOM does not implement the textContent setter's child removal.
  Object.defineProperty(rail, "textContent", { set() { while (rail.firstChild) rail.removeChild(rail.firstChild); } });
  rail.setAttribute("aria-label", "Flyby shots");
  editor.create({ $: byId, store: { get: () => null } });
  editor.refresh();
  const second = byId("fb-tab-1");
  second.focus(); second.click();
  assert.equal(document.activeElement, byId("fb-tab-1"));
  assert.equal(document.activeElement.getAttribute("aria-selected"), "true");
  assert.equal(panel.getAttribute("aria-labelledby"), "fb-tab-1");
  assert.equal(rail.getAttribute("aria-labelledby"), null);
  assert.equal(rail.getAttribute("aria-label"), "Flyby shots");
  document.activeElement.onkeydown({ key: "ArrowRight", preventDefault() {}, stopPropagation() {} });
  assert.equal(document.activeElement, byId("fb-tab-0"));
  assert.equal(panel.getAttribute("aria-labelledby"), "fb-tab-0");
  sb.__apex = { flybyCam: () => ({ u: 0, shot: "one", index: 0, eye: [0, 0, 0], fov: 40, onRoad: true, lat: null }) };
  byId("fb-tab-0").click();
  assert.match(byId("fb-status").textContent, /OFF THE TRACK/);
  assert.equal(byId("fb-status").classList.contains("fb-inside"), true);
});

test("#14165 N13: the flyby status keeps the verdict but shows u/eye/fov only at the debug log level", () => {
  const run = (debug) => {
    const { document, byId } = makeDom();
    const Log = { DEBUG: 4, info() {}, enabled: (cat, lvl) => debug && cat === "game" && lvl === 4 };   // js/core/log.js DEBUG = 4
    const sb = { document, FlybyPanel: FP, FlybySeq: { DEFAULT: goodList() }, Log };
    loadDom(sb);
    const editor = vm.runInNewContext(read("js/camera/flyby-editor.js") + "\nFlybyEditor", sb, { filename: absSrc("js/camera/flyby-editor.js") });
    const rail = byId("fb-shots");
    Object.defineProperty(rail, "textContent", { set() { while (rail.firstChild) rail.removeChild(rail.firstChild); } });
    editor.create({ $: byId, store: { get: () => null } });
    editor.refresh();
    sb.__apex = { flybyCam: () => ({ u: 0.25, shot: "one", index: 0, eye: [1, 2, 3], fov: 40, lift: 1.5, inside: { kind: "stand" } }) };
    byId("fb-tab-0").click();
    return byId("fb-status").textContent;
  };
  const plain = run(false);
  assert.doesNotMatch(plain, /eye |\bu 0|fov /, "no developer coordinates by default");
  assert.equal(plain, "one [0]  ·  lifted 1.5 m  ·  INSIDE A STAND — move this eye", "the shot, lift and verdict still show");
  assert.equal(run(true), "one [0]  ·  u 0.250  ·  eye 1, 2, 3  ·  fov 40  ·  lifted 1.5 m  ·  INSIDE A STAND — move this eye",
    "debug brings the readout back");
});

test("#14165 N13: the durations hint names the normalise button by its own label", () => {
  const label = (read("index.html").match(/<button[^>]*id="fb-norm"[^>]*>([^<]+)<\/button>/) || [])[1];
  const hint = (read("js/camera/flyby-editor.js").match(/\(press ([A-Z]+)\)/) || [])[1];
  assert.equal(hint, label, "the hint and the button agree");
});

test("an unavailable flyby preview retries on reopening without repeated requests during edits", async () => {
  const { document, byId } = makeDom();
  const sb = { document, FlybyPanel: FP, FlybySeq: { DEFAULT: goodList() }, Log: { info() {}, warn() {} } };
  loadDom(sb);   // Dom.rovingStep (#9550): dom.js loads long before the editor
  const editor = vm.runInNewContext(read("js/camera/flyby-editor.js") + "\nFlybyEditor", sb, { filename: absSrc("js/camera/flyby-editor.js") });
  const api = editor.create({ $: byId, store: { get: () => null }, els: { pmsettings: byId("pmsettings") }, snapGameCam() {} });
  byId("flyby").hidden = true;
  byId("fb-rows").dataset.built = "1";
  let attempts = 0;
  api.setApiLoader(() => {
    attempts++;
    if (attempts === 2) sb.__apex = { flybyCam: () => null };
  });
  api.openFlyby();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(byId("fb-status").textContent, "Preview unavailable. Reopen the editor to retry.");
  byId("fb-u").oninput();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attempts, 1);
  api.closeFlyby(false);
  api.openFlyby();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attempts, 2);
  assert.equal(byId("fb-status").textContent, "no track built yet — start a race, then pause");
});

/** FlybyPanel's module surface, evaluated on its own. `const` at top level is
 *  rewritten to `var` so the IIFE's assignment lands on the sandbox, the same
 *  trick tests/unit/ui-improve-pass.test.mjs uses for the other UI modules. */
function loadPanel() {
  const sb = withM4({ Math, JSON, Object, Array, Number, String, isFinite, Date, console });
  sb.window = sb;
  vm.runInNewContext(read("js/camera/flyby-panel.js").replace(/^const\b/gm, "var"), sb,
    { filename: absSrc("js/camera/flyby-panel.js") });
  assert.ok(sb.FlybyPanel, "js/camera/flyby-panel.js assigns the FlybyPanel global");
  return sb.FlybyPanel;
}

const FP = loadPanel();
// COPY VALUES (toBlob) lives on the lazy editor, beside its one caller (#10151 m2).
const FE = vm.runInNewContext(read("js/camera/flyby-editor.js") + "\nFlybyEditor",
  { FlybyPanel: FP, Log: { info() {}, warn() {} } }, { filename: absSrc("js/camera/flyby-editor.js") });

/** A minimal list that passes everything, as the starting point for each case. */
function goodList() {
  const shot = (id, at) => ({
    id, dur: 0.5, ease: "inOut",
    eye: [{ at, off: -40, x: 8, y: 6 }, { at, off: 10, x: 6, y: 5 }],
    look: [{ at, off: 0, x: 0, y: 0.8 }, { at, off: 40, x: 0, y: 0.8 }],
    fov: [36, 40],
  });
  return [shot("one", "start"), shot("two", "corner")];
}

test("fromSaved clamps an all-finite fov pair and passes any other shot through untouched (#7151 row #7114 pin)", () => {
  const v = FP.SHOTS_VERSION;
  const shot = (fov) => ({ id: "a", dur: 1, fov });
  const bad = [[NaN, 40], [36, Infinity], [-Infinity, 40], ["40", 40], [null, 40], [undefined, 40], [{}, 40]];
  const shots = bad.map(shot);
  const out = FP.fromSaved({ v, shots });
  for (let i = 0; i < bad.length; i++) assert.equal(out[i], shots[i], `fov ${JSON.stringify(bad[i])} kept as-is`);
  const ok = shot([1, 500]), mid = shot([-0, 45.5]);
  const [o, m] = FP.fromSaved({ v, shots: [ok, mid] });
  assert.notEqual(o, ok, "a finite pair is copied, never edited in place");
  assert.deepEqual(Array.from(o.fov), [FP.FOV.min, FP.FOV.max]);
  assert.deepEqual(ok.fov, [1, 500], "the saved list is not mutated");
  assert.deepEqual(Array.from(m.fov), [FP.FOV.min, 45.5]);
});

/* ── the list algebra ─────────────────────────────────────────────────────── */

test("the pickers reach every corner, a normalised one-shot list, and name the height offset", () => {
  for (let n = 1; n <= 18; n++) assert.ok(FP.CORNER_NS.includes(String(n)), `corner ${n} is pickable`);
  const one = FP.normaliseDurs([goodList()[0]]);
  assert.ok(one[0].dur <= FP.DUR.max, `a normalised single shot (dur ${one[0].dur}) fits the slider (max ${FP.DUR.max})`);
  assert.equal(FP.fieldLabel("centre", "y"), "HEIGHT OFFSET");
  assert.equal(FP.fieldLabel("landmark", "y"), "HEIGHT OFFSET");
  assert.equal(FP.fieldLabel("corner", "y"), FP.FIELD.y.label);
});

test("#1575: radius-authored editor fields display their live metre equivalent", () => {
  assert.equal(FP.metricValue("distR", 1.2, 500), "600 m");
  assert.equal(FP.metricValue("yR", 0.3, 500), "150 m");
  assert.equal(FP.metricValue("x", 4, 500), null);
});

test("the module freezes and exports its pure operations", () => {
  assert.ok(Object.isFrozen(FP), "FlybyPanel is frozen");
  for (const fn of ["create", "addShot", "duplicateShot", "deleteShot", "moveShot",
                    "normaliseDurs", "shotErrors", "validateShots", "switchPoseAt"]) {
    assert.equal(typeof FP[fn], "function", `FlybyPanel.${fn} is exported`);
  }
});

test("add inserts AFTER the selection and never collides an id", () => {
  const before = goodList();
  const after = FP.addShot(before, 0);
  assert.equal(after.length, 3);
  assert.deepEqual(after.map((s) => s.id), ["one", "shot", "two"]);
  assert.deepEqual(before.map((s) => s.id), ["one", "two"], "the input list is not mutated");
  // The new shot must itself be valid, or ADD hands the author a list that
  // cannot be copied out until they find which field is missing.
  // Spread into a host array: the module is evaluated in its own VM realm, so
  // the array it returns has that realm's Array.prototype and deepStrictEqual
  // (rightly) calls it a different type.
  assert.deepEqual([...FP.validateShots(FP.normaliseDurs([after[1]]))], []);
});

test("duplicate copies the shot and renames the copy", () => {
  const out = FP.duplicateShot(goodList(), 0);
  assert.deepEqual(out.map((s) => s.id), ["one", "one-2", "two"]);
  assert.deepEqual(out[1].eye, out[0].eye, "the copy carries the framing");
  out[1].eye[0].x = 99;
  assert.notEqual(out[0].eye[0].x, 99, "…as a deep copy, not a shared reference");
});

/* THE LIST MAY NOT BE EMPTIED. FlybySeq.solve() falls back to its own DEFAULT
   when handed an empty array, so a zero-shot editor would preview the SHIPPED
   sequence while claiming to preview the edit — the one state in which the live
   preview lies about what it is showing. */
test("delete removes one shot and refuses the last", () => {
  const out = FP.deleteShot(goodList(), 0);
  assert.deepEqual(out.map((s) => s.id), ["two"]);
  const kept = FP.deleteShot(out, 0);
  assert.deepEqual(kept.map((s) => s.id), ["two"], "the final shot survives DELETE");
});

test("reorder moves a shot and ignores a move off either end", () => {
  const list = goodList();
  assert.deepEqual(FP.moveShot(list, 1, -1).map((s) => s.id), ["two", "one"]);
  assert.deepEqual(FP.moveShot(list, 0, -1).map((s) => s.id), ["one", "two"], "already first");
  assert.deepEqual(FP.moveShot(list, 1, 1).map((s) => s.id), ["one", "two"], "already last");
});

test("normalise rescales durations to sum to exactly 1", () => {
  const list = goodList().map((s) => ({ ...s, dur: 0.4 }));       // sums to 0.8
  const out = FP.normaliseDurs(list);
  const sum = out.reduce((a, s) => a + s.dur, 0);
  assert.ok(Math.abs(sum - 1) < 1e-6, `durations sum to ${sum}`);
  assert.ok(Math.abs(out[0].dur - out[1].dur) < 1e-6, "…keeping their relative weights");
});

test("switching a pose's anchor carries what the new anchor can still use", () => {
  const pose = { at: "corner", n: "first", off: -40, x: 8, y: 6 };
  const centre = FP.switchPoseAt(pose, "centre");
  assert.equal(centre.at, "centre");
  assert.equal(centre.y, 6, "height survives the switch");
  assert.equal(centre.off, undefined, "an arc offset means nothing around the lap's centroid");
  assert.equal(typeof centre.distR, "number", "and the new anchor's own fields arrive with defaults");
  assert.equal(FP.switchPoseAt(pose, "nonsense").at, "corner", "an unknown anchor changes nothing");
});

/* ── the export, and the bake it is aimed at ──────────────────────────────── */

test("COPY VALUES emits the one name bake-flyby.mjs accepts", () => {
  const blob = FE.toBlob(FP.normaliseDurs(goodList()));
  assert.match(blob, /^window\.FlybyShots = \[/,
    "the name is the interlock: bake-flyby.mjs does a FULL REPLACE and refuses every other name");
  const round = parseBlob(blob);
  assert.deepEqual(round.map((s) => s.id), ["one", "two"], "…and the blob parses back to the list");
});

test("the panel's validator and the bake tool's validator agree", () => {
  const cases = [
    FP.normaliseDurs(goodList()),
    (() => { const l = FP.normaliseDurs(goodList()); l[0].eye[0].at = "somewhere"; return l; })(),
    (() => { const l = FP.normaliseDurs(goodList()); l[0].dur = 0.9; return l; })(),
    (() => { const l = FP.normaliseDurs(goodList()); l[1].ease = "bounce"; return l; })(),
  ];
  // Compared on the CLAIM, not the prose: both ends carry the same rules, but
  // the bake's duration message goes on to explain what a fraction of a run is
  // (a CLI has room to; a panel row does not). The part before the dash is the
  // finding, and THAT may not drift.
  const claims = (l) => l.map((s) => String(s).split(" \u2014 ")[0]);
  for (const list of cases) {
    assert.deepEqual(claims([...FP.validateShots(list)]), claims(bakeValidate(list)),
      "two copies of one rule set, so neither end is the only guard — they may not drift");
  }
});

test("a good blob validates", () => {
  assert.deepEqual(bakeValidate(FP.normaliseDurs(goodList())), []);
  // And the shipped DEFAULT itself — the sequence this tool would replace —
  // must pass its own validator, or the bake refuses a round trip of no change.
  const src = read("js/camera/flyby-shots-data.js");
  const m = src.match(/^ {2}const DEFAULT = \[[\s\S]*?^ {2}\];/m);
  assert.ok(m, "flyby-shots-data.js's DEFAULT array is where bake-flyby.mjs's anchored regex expects it");
  const shipped = vm.runInNewContext("(" + m[0].replace(/^ {2}const DEFAULT = /, "").replace(/;$/, "") + ")");
  assert.deepEqual(bakeValidate(shipped), [], "the shipped sequence passes the rules the editor enforces");
});

test("the panel's pose-number rules accept the shipped DEFAULT, fields it leaves out included", () => {
  const src = read("js/camera/flyby-shots-data.js");
  const m = src.match(/^ {2}const DEFAULT = \[[\s\S]*?^ {2}\];/m);
  const shipped = vm.runInNewContext("(" + m[0].replace(/^ {2}const DEFAULT = /, "").replace(/;$/, "") + ")");
  assert.deepEqual([...FP.shotErrors(shipped)], [], "a `centre` pose with no `y` is solve()'s default, not an error");
});

test("a present pose field must be a finite number inside its slider range", () => {
  const poison = (mut) => { const l = goodList(); mut(l[0].eye[0]); return [...FP.shotErrors(l)]; };
  assert.match(poison((p) => { p.x = "abc"; })[0], /eye\[0\] x must be a number/, "x: \"abc\" is named");
  assert.equal(poison((p) => { p.y = null; }).length, 1, "y: null");
  assert.equal(poison((p) => { p.off = NaN; }).length, 1, "NaN");
  assert.equal(poison((p) => { p.off = 1e9; }).length, 1, "far outside ARC OFFSET's range");
  assert.equal(poison((p) => { p.x = Infinity; }).length, 1, "Infinity");
  assert.equal(poison((p) => { delete p.x; }).length, 0, "an absent field is a default, not an error");
});

// hunt3 6-F5: a saved fov of [0, 0] passed (finite) and the flyby, which skips
// the race camera's FOV cap, projected with fovY 0.
test("a shot's fov must sit inside the FOV slider's range", () => {
  const fov = (v) => { const l = goodList(); l[0].fov = v; return [...FP.shotErrors(l)]; };
  assert.equal(fov([FP.FOV.min, FP.FOV.max]).length, 0, "both ends of the slider are playable");
  assert.match(fov([0, 0])[0] || "", /fov must be from 15 to 90/, "fov 0 is named");
  assert.equal(fov([40, 1e6]).length, 1, "far above the slider");
  assert.equal(fov([-40, 40]).length, 1, "negative");
});

// …and a list ALREADY SAVED with a free-camera fov (20-110°) before that range
// check is clamped on load, not refused for the shipped flyby (fov only).
test("a saved fov outside the slider is clamped on load, the rest of the list kept", () => {
  const l = FP.normaliseDurs(goodList());
  l[0].fov = [110, 100]; l[1].fov = [0, 40];
  const saved = FP.savedForm(l);
  const { panel, warned } = panelWith(saved);
  const got = panel.loadSaved();
  assert.ok(got, `the edited list still plays: ${warned.join(" | ")}`);
  assert.deepEqual([...got[0].fov], [FP.FOV.max, FP.FOV.max]);
  assert.deepEqual([...got[1].fov], [FP.FOV.min, 40]);
  assert.deepEqual([...saved.shots[0].fov], [110, 100], "the stored value is not rewritten in place");
  const bad = FP.normaliseDurs(goodList()); bad[0].fov = ["wide", 40];
  assert.equal(panelWith(FP.savedForm(bad)).panel.loadSaved(), null, "a non-number fov is still refused");
});

// The FREE CAMERA flies at 20-110°; SET SHOT START copied that fov into the
// shot unclamped, so a 110° view saved a list the range check then refused.
test("SET SHOT START from a 110° free-camera view saves a shot that passes shotErrors", () => {
  const anything = () => {
    const vals = new Map();
    const p = new Proxy(function () {}, {
      get(_t, k) {
        if (vals.has(k)) return vals.get(k);
        if (k === Symbol.toPrimitive) return () => "";
        if (k === Symbol.iterator) return function* () {};
        if (k === "then") return undefined;
        return anything();
      },
      set(_t, k, v) { vals.set(k, v); return true; },
      apply() { return anything(); },
    });
    return p;
  };
  const els = new Map(), $ = (id) => { if (!els.has(id)) els.set(id, anything()); return els.get(id); };
  const map = new Map([["flybyShots", FP.savedForm(FP.normaliseDurs(goodList()))]]);
  let entered = null;
  const sb = withM4({ Math, JSON, Object, Array, Number, String, isFinite, Date, console, Map, Set, Promise,
    Log: { info() {}, warn() {}, debug() {} }, document: anything(), setTimeout: () => 0, clearTimeout() {},
    FreeCam: { enterFrom: (o) => { entered = o; return true; } } });
  sb.window = sb;
  vm.runInNewContext(read("js/camera/flyby-panel.js").replace(/^const\b/gm, "var"), sb, { filename: absSrc("js/camera/flyby-panel.js") });
  vm.runInNewContext(read("js/camera/flyby-editor.js").replace(/^const\b/gm, "var"), sb, { filename: absSrc("js/camera/flyby-editor.js") });
  const G = new Proxy({ $, els: anything(), store: { get: (k, d) => (map.has(k) ? map.get(k) : d), set: (k, v) => { map.set(k, v); return true; } },
    dbgCam: { eye: [0, 5, 0], target: [0, 0, 50], fov: 110 } }, { get: (t, k) => (k in t ? t[k] : anything()) });
  sb.FlybyEditor.create(G);
  $("fb-freecam").onclick();
  assert.ok(entered && entered.actions, "the editor entered the free camera with its SET SHOT actions");
  const pose = { at: "start", off: 0, x: 0, y: 5 };
  entered.actions[0].run({ shot: { eye: [pose], look: [{ at: "start", off: 50, x: 0, y: 1 }], fov: [110] }, err: { eye: 0, look: 0 } });
  const list = FP.fromSaved(map.get("flybyShots"));
  assert.equal(list[0].fov[0], FP.FOV.max, "the copied fov is held to the shot table's range");
  assert.deepEqual([...FP.shotErrors(list)], [], "the saved list stays playable");
  // #10151 m1: a view past the ARC OFFSET range is refused, not saved.
  const msg = entered.actions[1].run({ shot: { eye: [{ at: "start", off: 900, x: 0, y: 5 }], look: [pose], fov: [50] }, err: { eye: 0, look: 0 } });
  assert.equal(String(msg).startsWith("This view cannot be held"), true);
  assert.deepEqual([...FP.shotErrors(FP.fromSaved(map.get("flybyShots")))], [], "the refused view left the save playable");
});

/** The lazy editor on the mini DOM, open, with a stub circuit of `turns` corners (#12560). */
function openEditor({ turns = 0, list = goodList(), extra = {} } = {}) {
  const { document, byId } = makeDom();
  const calls = [];
  const sb = { document, FlybyPanel: FP, FlybySeq: { DEFAULT: goodList() }, Log: { info() {}, warn() {} },
    TrackMaps: { corners: () => Array.from({ length: turns }, (_, i) => ({ turn: i + 1 })) },
    __apex: { flybyCam: (...a) => { calls.push(a); return null; } }, ...extra };
  loadDom(sb);
  const editor = vm.runInNewContext(read("js/camera/flyby-editor.js") + "\nFlybyEditor", sb, { filename: absSrc("js/camera/flyby-editor.js") });
  const map = new Map([["flybyShots", FP.savedForm(FP.normaliseDurs(list))]]);
  const api = editor.create({ $: byId, els: { pmsettings: byId("pmsettings") }, snapGameCam() {}, track: { def: {} },
    store: { get: (k, d) => (map.has(k) ? map.get(k) : d), set: (k, v) => { map.set(k, v); return true; } } });
  api.setApiLoader(() => {});
  api.openFlyby();
  return { api, editor, byId, calls, map, sb };
}

test("#12560 E1: a 27-turn circuit's CORNER select shows and offers T20", () => {
  const list = goodList(); list[1].look[0] = { at: "corner", n: 20, off: 0, x: 0, y: 0.8 };
  const { api, editor, byId, sb } = openEditor({ turns: 27, list });
  const sel = byId("fb-in-look0-n");
  // A real <select> ignores a value no option carries, and shows blank — the defect.
  const has = (v) => sel.children.some((o) => o.value === v);
  let shown = sel.value;
  Object.defineProperty(sel, "value", { get: () => shown, set(v) { shown = has(String(v)) ? String(v) : ""; } });
  byId("fb-tab-1").click();
  editor.refresh();
  assert.equal(sel.value, "20");
  assert.ok(has("27") && !has("28"), "options run to the circuit's last turn");
  sb.TrackMaps = { corners: () => new Array(19) };   // a 19-turn circuit: the select shrinks back, n 20 kept
  editor.refresh();
  assert.ok(has("20") && !has("21"), "a smaller circuit drops the old circuit's extra turns");
  assert.equal(api.isOpen(), true);
});

test("#12560 E2: SET SHOT START from the free camera saves without a hidden preview", () => {
  let entered = null;
  const { byId, calls, map } = openEditor({ extra: { FreeCam: { enterFrom: (o) => { entered = o; return true; } } } });
  byId("fb-freecam").onclick();
  assert.equal(byId("flyby").hidden, true, "the free camera closed the editor");
  assert.ok(entered && entered.actions, "the free camera got its SET SHOT actions");
  calls.length = 0;
  const before = map.get("flybyShots");
  const eye = { at: "start", off: 0, x: 0, y: 5 };
  const msg = entered.actions[0].run({ shot: { eye: [eye], look: [{ at: "start", off: 50, x: 0, y: 1 }], fov: [50] }, err: { eye: 0, look: 0 } });
  assert.match(String(msg), /starts here/);
  assert.notEqual(map.get("flybyShots"), before, "the pose was saved");
  assert.equal(calls.length, 0, "__apex.flybyCam was not called with #flyby hidden");
});

test("n and rank must name a corner, a slot and a landmark", () => {
  const one = (pose) => { const l = goodList(); l[0].look[0] = pose; return [...FP.shotErrors(l)].length; };
  assert.equal(one({ at: "corner", n: "slowest" }), 0);
  assert.equal(one({ at: "corner", n: 7 }), 0);
  assert.equal(one({ at: "corner", n: "bogus" }), 1);
  assert.equal(one({ at: "corner", n: -5 }), 1);
  assert.equal(one({ at: "slot", n: "player" }), 0);
  assert.equal(one({ at: "slot", n: 4 }), 0);
  assert.equal(one({ at: "slot", n: -3 }), 1);
  assert.equal(one({ at: "landmark", rank: 2 }), 0);
  assert.equal(one({ at: "landmark", rank: 99 }), 1);
  assert.equal(one({ at: "landmark", rank: "0" }), 1);
});

test("loadSaved() refuses a damaged file instead of flying non-finite frames", () => {
  for (const mut of [(p) => { p.x = "abc"; }, (p) => { p.y = null; }]) {
    const l = FP.normaliseDurs(goodList());
    mut(l[0].eye[0]);
    const { panel, warned } = panelWith(FP.savedForm(l));
    assert.equal(panel.loadSaved(), null, "the shipped sequence plays instead");
    assert.match(warned.join("\n"), /unusable/);
  }
});

test("a DELTA-named blob is refused, with the reason", () => {
  const blob = FE.toBlob(FP.normaliseDurs(goodList())).replace("window.FlybyShots", "window.FlybyEdits");
  assert.throws(() => parseBlob(blob), (e) => {
    assert.match(e.message, /FlybyEdits/, "the refusal names the blob it was handed");
    assert.match(e.message, /FlybyShots/, "…and the name it wanted");
    assert.match(e.message, /REPLACES|delete/i, "…and why: this is a full replace, not a merge");
    return true;
  });
});

test("an unknown pose anchor is refused", () => {
  const list = FP.normaliseDurs(goodList());
  list[1].look[1] = { at: "landmarks", rank: 0 };      // plural: a real typo, not a fantasy one
  const bad = bakeValidate(list);
  assert.equal(bad.length, 1);
  assert.match(bad[0], /unknown at: "landmarks"/);
  assert.throws(() => parseBlob(FE.toBlob(list)), /will not bake/);
});

test("durations that do not sum to 1 are refused", () => {
  const list = goodList();                  // two shots at 0.5 each -> 1.0
  list[0].dur = 0.9;                        // …now 1.4
  const bad = bakeValidate(list);
  assert.equal(bad.length, 1);
  assert.match(bad[0], /sum to 1\.4000, not 1/);
  // Just inside the tolerance is fine: the editor's sliders step in 0.005 and a
  // hand-rounded list should not be rejected for a thousandth.
  const near = goodList();
  near[0].dur = 0.505;
  assert.deepEqual(bakeValidate(near), []);
});

/* ── the write ────────────────────────────────────────────────────────────── */

test("the bake replaces the DEFAULT literal and nothing else", () => {
  const src = read("js/camera/flyby-shots-data.js");
  const list = FP.normaliseDurs(goodList());
  const out = bake(src, list);
  assert.notEqual(out, src);
  assert.ok(out.includes(render(list)), "the new literal is written verbatim");
  assert.ok(out.includes("const FlybyShotsData = (function () {"), "the module survives");
  assert.ok(out.includes("Object.freeze(FlybyShotsData);"), "…including its tail");
  // The header comment documents the pose shape with the same words; an
  // unanchored regex would have eaten the documentation instead of the data.
  assert.ok(out.includes('{ at: "start"|"pole"|"grid"|"corner", n, off, x, y }'),
    "the header comment is untouched — the regex is anchored at two-space indent for this reason");
  assert.equal(out.match(/^ {2}const DEFAULT = \[/gm).length, 1, "still exactly one DEFAULT");
});

test("a bake keeps DEFAULT's rationale comments", () => {
  // Rebaking the shipped list as data used to delete every comment inside
  // DEFAULT — the "why" of each shot. Same list in, every comment line out.
  const src = read("js/camera/flyby-shots-data.js");
  const lit = DEFAULT_RE.exec(src)[0];
  const list = parseLiteral(lit.replace(/^ {2}const DEFAULT = /, "").replace(/;\s*$/, ""));
  assert.ok(list.length > 3, "parsed the shipped DEFAULT");
  const out = DEFAULT_RE.exec(bake(src, list))[0];
  const comments = lit.split("\n").filter((l) => l.trim().startsWith("//"));
  assert.ok(comments.length > 5, "DEFAULT carries comments to keep");
  for (const c of comments) assert.ok(out.includes(c), "lost in the bake: " + c.trim());
  // A dropped shot takes its own comments; the others stay.
  const out2 = DEFAULT_RE.exec(bake(src, list.filter((s) => s.id !== "turn-mid")))[0];
  assert.ok(!/Held on the APEX/.test(out2), "turn-mid's own note leaves with it");
  assert.ok(/and then the grid you start from/.test(out2), "a section comment before a surviving shot stays");
});

/* ── DO THE EDITS REACH THE FLYBY? ────────────────────────────────────────────
 *
 * Reported 2026-09-18: "once I hit done in the editor it doesn't actually change
 * the start shots." They did not. DONE only closed the sheet — the edited list
 * lived in the panel's closure, nothing wrote it anywhere, and js/game.js called
 * FlybySeq.solve(track, progress) with NO third argument, so the pre-race flyby
 * played the shipped DEFAULT however long the author spent framing it. The
 * preview was honest and everything after it was thrown away.
 *
 * Source guards, because the thing they protect is a WIRE between two files that
 * no data test can see: the panel's own persistence lives behind create(G) and a
 * DOM this container cannot boot, and the flyby itself needs a GPU to look at.
 */

/** Every `FlybySeq.solve(...)` call in `src`, paren-balanced. A `[^)]*` match
 *  stops at the first `)`, which here is `flybyProgress()`'s — it would report a
 *  correct three-argument call as a two-argument one. */
function solveCalls(src) {
  const out = [];
  for (let at = src.indexOf("FlybySeq.solve("); at >= 0; at = src.indexOf("FlybySeq.solve(", at + 1)) {
    let depth = 0;
    for (let i = src.indexOf("(", at); i < src.length; i++) {
      if (src[i] === "(") depth++;
      else if (src[i] === ")" && --depth === 0) { out.push(src.slice(at, i + 1)); break; }
    }
  }
  return out;
}

/** The top-level arguments of one such call. */
function argsOf(call) {
  const inner = call.slice(call.indexOf("(") + 1, -1);
  const args = [];
  let depth = 0, start = 0;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (c === "," && depth === 0) { args.push(inner.slice(start, i).trim()); start = i + 1; }
  }
  args.push(inner.slice(start).trim());
  return args;
}

test("solve() is handed the saved list, not just a track and a progress", () => {
  const calls = solveCalls(read("js/game.js"));
  assert.ok(calls.length, "js/game.js no longer solves the flyby — this guard is reading the wrong file");
  for (const call of calls) {
    assert.equal(argsOf(call).length, 3,
      "FlybySeq.solve() falls back to the shipped DEFAULT when it is handed no shot list, so a two-argument " +
      "call here means the editor's saved shots are silently ignored: " + call);
  }
});

test("the panel saves on every edit, and a pristine list clears the key", () => {
  const src = read("js/camera/flyby-editor.js");
  assert.match(src, /function edited\(\)\s*\{\s*cancelSoon\(\);\s*persist\(\);/,
    "edited() is the one funnel every mutation goes through — persisting anywhere else means DONE, ESCAPE or " +
    "QUIT can still lose an afternoon of framing");
  // A slider drag (editing(), #10157 m3) saves once it settles; close and `change` flush it (behaviour tests below).
  assert.match(src, /store\.set\("flybyShots", pristine \? null : savedForm\(list\)\)/,
    "storing a COPY of the shipped default would pin this player to today's shots and ignore every later " +
    "change to them — an unedited list has to clear the key instead");
});

test("a saved list is read back through shotErrors, not the bake's sum rule", () => {
  // solve() normalises by the durations' own total, so a list nobody pressed
  // NORMALISE on plays exactly as the editor previewed it. Holding a SAVED list
  // to the bake rule would throw the edit away and fall back to the shipped
  // sequence — the very defect this pass fixed, one layer down.
  const loose = FP.normaliseDurs(goodList()).map((s) => ({ ...s, dur: s.dur * 3 }));
  // Spread both: the panel is evaluated in a vm sandbox, so its arrays carry the
  // SANDBOX's Array.prototype and deepStrictEqual compares prototypes.
  assert.deepEqual([...FP.shotErrors(loose)], [], "an un-normalised but structurally sound list is playable");
  assert.ok([...FP.validateShots(loose)].some((m) => /sum/.test(m)),
    "...and still refused by the BAKE validator");
  // Behaviourally, through the real loadSaved() (panelWith below).
  assert.ok(panelWith(FP.savedForm(loose)).panel.loadSaved(),
    "loadSaved() must use the playable rule set, not the bake one");
});

/* ── the saved list, read back through a real create(G) ───────────────────── */

/** create(G) against a stub G: every $() is an inert object (the panel only
 *  assigns handlers at create time), and `store` is a Map, so loadSaved() — the
 *  function game.js calls at every run start — runs for real. */
function panelWith(saved) {
  const warned = [];
  const sb = withM4({ Math, JSON, Object, Array, Number, String, isFinite, Date, console,
    Log: { info() {}, warn: (_t, m) => warned.push(String(m)) } });
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(read("js/ui/dom.js").replace(/^const\b/m, "var"), sb, { filename: absSrc("js/ui/dom.js") });
  vm.runInContext(read("js/camera/flyby-panel.js").replace(/^const\b/gm, "var"), sb, { filename: absSrc("js/camera/flyby-panel.js") });
  const map = new Map([["flybyShots", saved]]);
  const G = { $: () => ({ style: {}, dataset: {} }), els: {},
    store: { get: (k, d) => (map.has(k) ? map.get(k) : d), set: (k, v) => { map.set(k, v); return true; } } };
  return { panel: sb.FlybyPanel.create(G), warned, map };
}

test("a saved list round-trips only in the current pose meaning", () => {
  const list = FP.normaliseDurs(goodList());
  const cur = panelWith(FP.savedForm(list));
  assert.deepEqual(JSON.parse(JSON.stringify(cur.panel.loadSaved())), JSON.parse(JSON.stringify(list)));
  // A BARE ARRAY is what the editor saved while bearings were world bearings and
  // a corner's +x was its right. Structurally it is perfect, which is exactly
  // why it needs refusing by version: loaded, every such shot plays mirrored.
  const legacy = panelWith(list);
  assert.equal(legacy.panel.loadSaved(), null, "a pre-version (bare array) list is not played");
  assert.match(legacy.warned.join("\n"), /predate/, "…and the log says why");
  assert.ok(legacy.map.get("flybyShots"), "…nor deleted: the next edit overwrites it");
  assert.equal(panelWith({ v: FP.SHOTS_VERSION + 1, shots: list }).panel.loadSaved(), null,
    "a list from a NEWER build is not guessed at either");
  assert.equal(panelWith({ v: FP.SHOTS_VERSION, shots: [{ id: "x" }] }).panel.loadSaved(), null,
    "the version is not a pass: the list is still held to shotErrors");
  assert.equal(panelWith(null).panel.loadSaved(), null, "nothing saved -> the shipped sequence");
});

test("loadSaved hands out a copy, not the store's cached object", () => {
  // store.get() returns its cache entry; game.js keeps the result as the list
  // the render path flies, and the panel edits ITS list in place. Shared, every
  // slider drag moved the live sequence and the store cache without a save.
  const saved = FP.savedForm(FP.normaliseDurs(goodList()));
  const { panel } = panelWith(saved);
  const a = panel.loadSaved();
  a[0].eye[0].x = 999;
  assert.notEqual(saved.shots[0].eye[0].x, 999);
  assert.notEqual(panel.loadSaved()[0].eye[0].x, 999);
});

/* ── the blob as COPY VALUES actually emits it ────────────────────────────── */

test("an invalid copy's warning header does not hide the reasons", () => {
  // COPY VALUES prefixes a list that will not bake with `// THIS LIST WILL NOT
  // BAKE:` lines. Those lines used to hide the assignment name, so the bake
  // reported a parse error about `window` instead of the rule that failed, and
  // tools/shot/flyby.mjs --shots could not preview the blob at all.
  const loose = goodList();                                   // sums to 1 …
  loose[0].dur = 0.9;                                         // … now 1.4
  const bad = [...FP.validateShots(loose)];
  const blob = "// THIS LIST WILL NOT BAKE:\n// " + bad.join("\n// ") + "\n" + FE.toBlob(loose);
  assert.equal(blobName(blob), "FlybyShots", "the name is found under the header");
  assert.deepEqual(readBlob(blob).map((s) => s.id), ["one", "two"], "…and the list still reads, for a preview");
  assert.throws(() => parseBlob(blob), /sum to 1\.4000/, "the bake names the rule, not a parse error");
});

test("the literal fallback is data only: no process, no hang", () => {
  assert.throws(() => readBlob("[process.exit(3)]"), /Could not parse/);
  assert.throws(() => readBlob("[globalThis.require('fs')]"), /Could not parse/);
  assert.throws(() => readBlob("[(() => { for (;;); })()]"), /Could not parse/, "a runaway literal times out");
  // Unquoted keys — the shape the panel emits — still parse, into HOST arrays.
  const v = readBlob('[{ id: "a", eye: [1, 2] }]');
  assert.ok(Array.isArray(v) && Array.isArray(v[0].eye), "host-realm arrays after the round trip");
});

test("the structural half agrees too — what a PREVIEW is held to", () => {
  const cases = [
    goodList().map((s) => ({ ...s, dur: s.dur * 3 })),      // loose sum: playable
    (() => { const l = goodList(); l[0].fov = [40]; return l; })(),
    (() => { const l = goodList(); l[0].fov = [0, 40]; return l; })(),      // under the slider
    (() => { const l = goodList(); l[1].fov = [40, 120]; return l; })(),    // over it
    (() => { const l = goodList(); l[0].fov = [FP.FOV.min, FP.FOV.max]; return l; })(),   // both ends play
    (() => { const l = goodList(); l[1].look = [{ at: "start" }]; return l; })(),
    [],
  ];
  assert.deepEqual({ min: bakeFov.min, max: bakeFov.max }, { min: FP.FOV.min, max: FP.FOV.max },
    "the bake's FOV range mirrors the panel's slider");
  for (const list of cases) {
    assert.deepEqual([...FP.shotErrors(list)], bakeShotErrors(list),
      "tools/shot/flyby.mjs --shots uses the bake's copy; the panel's saved list uses its own");
  }
});

test("the preview flies a COPY re-taken when the list's contents change", () => {
  // FlybySeq caches plans and corner bindings per shot/list object, and the
  // sliders edit the list in place: passing it straight to flybyCam previewed
  // the first plan forever (a corner shot's x/y/off/corner did nothing).
  const src = read("js/camera/flyby-editor.js");
  assert.ok(!/flybyCam\(u, ensure\(\)\)/.test(src), "preview does not hand FlybySeq the list it edits in place");
  assert.match(src, /flybyCam\(u, playable\(\)\)/, "preview flies playable()");
  assert.match(src, /JSON\.stringify\(ensure\(\)\)/, "playable() keys its copy on the list's contents");
});

// 3-F1 (round-3 hunt): CAMERA TUNER / FLYBY EDITOR retry after one file of
// LAZY_CAM_EDITOR failed re-injected the one that had already run: its
// script-level `const` threw "already declared" (the red JS-error overlay).
test("a camera-editor retry after a partial load failure injects only the file that failed (3-F1)", async () => {
  const GLOBALS = { "js/camera/tuner-panel.js": "CamTunerEditor", "js/camera/flyby-editor.js": "FlybyEditor" };
  const FAIL = "js/camera/tuner-panel.js";
  const evaluated = new Set(), redeclared = [], attempts = [];
  let attempt = 0;
  const sb = withM4({ Math, JSON, Object, Array, Number, String, isFinite, Date, console, Promise, Set, Map, setTimeout, clearTimeout,
    Log: { info() {}, warn() {}, debug() {} },
    ApexRoster: { LAZY_CAM_EDITOR: Object.keys(GLOBALS), LAZY_CAM_EDITOR_EDGES: [], DEFERRED_EDGES: [] } });
  sb.window = sb; sb.__APEX_BUILD = 1;
  sb.document = {
    createElement: () => ({ dataset: {}, remove() {} }),
    head: { appendChild(el) {
      const src = el.src.replace(/\?v=.*$/, "");
      attempts[attempt].push(src);
      setTimeout(() => {
        if (attempt === 1 && src === FAIL) { el.onerror(); return; }   // one dropped request
        if (evaluated.has(src)) redeclared.push(src);                  // == SyntaxError: already declared
        evaluated.add(src); sb[GLOBALS[src]] = {};
        el.onload();
      }, 0);
    } },
  };
  vm.createContext(sb);
  vm.runInContext(read("js/core/script-loader.js").replace(/^const\b/gm, "var"), sb, { filename: absSrc("js/core/script-loader.js") });
  vm.runInContext(read("js/camera/flyby-panel.js").replace(/^const\b/gm, "var"), sb, { filename: absSrc("js/camera/flyby-panel.js") });
  attempt = 1; attempts[1] = [];
  assert.equal(await sb.FlybyPanel.ensureCamEditor(), false, "the first open fails on the dropped file");
  assert.ok(evaluated.has("js/camera/flyby-editor.js"), "flyby-editor.js ran on the first attempt");
  attempt = 2; attempts[2] = [];
  assert.equal(await sb.FlybyPanel.ensureCamEditor(), true, "the retry opens the editor");
  assert.deepEqual(attempts[2], [FAIL], "only the file that failed is asked for again");
  assert.deepEqual(redeclared, [], "no file was evaluated twice (no 'already declared' overlay)");
});

// Deferred real ScriptLoader delivery: exercise the public boot facades without
// constructing either visual editor. Editor creation deliberately overwrites
// its button handler, as the shipped editor modules do.
function deferredTool(kind) {
  const observers = new Set(), scripts = [], requested = [], opened = [], closed = [];
  let delayedObserverDelivery = false, beforeCreate = null;
  const delayedObservers = [];
  class Observer {
    constructor(callback) { this.callback = callback; this.targets = new Set(); this.records = []; observers.add(this); }
    observe(target) { this.targets.add(target); }
    disconnect() { this.targets.clear(); this.records = []; }
    takeRecords() { return this.records.splice(0); }
  }
  function element(id, hidden = false) {
    let value = hidden;
    return { id, style: {}, dataset: {}, disabled: false, isConnected: true,
      closest: () => ids.get("pm-panel-visual"),
      get hidden() { return value; },
      set hidden(next) {
        if (value === !!next) return;
        const oldValue = value ? "" : null; value = !!next;
        for (const observer of observers) if (observer.targets.has(this)) {
          observer.records.push({ type: "attributes", attributeName: "hidden", target: this, oldValue });
          const deliver = () => { const records = observer.takeRecords(); if (records.length) observer.callback(records); };
          if (delayedObserverDelivery) delayedObservers.push(deliver); else queueMicrotask(deliver);
        }
      },
    };
  }
  const ids = new Map(["pmsettings", "pm-panel-visual", "pm-camtune", "pm-flyby", "pm-lighting"].map((id) => [id, element(id)]));
  ids.set("pm-panel-display", element("pm-panel-display", true));
  const G = { state: "race", paused: true, $: (id) => ids.get(id) || null,
    els: { pmsettings: ids.get("pmsettings") }, store: { get: (_key, fallback) => fallback } };
  const sb = withM4({ Log: { info() {}, warn() {}, debug() {} }, MutationObserver: Observer,
    ApexRoster: { LAZY_CAM_EDITOR: ["js/camera/tuner-panel.js", "js/camera/flyby-editor.js"], LAZY_CAM_EDITOR_EDGES: [], DEFERRED_EDGES: [] } });
  sb.window = sb;
  sb.document = { getElementById: G.$, createElement: () => ({ dataset: {}, remove() {} }),
    head: { appendChild(script) { scripts.push(script); requested.push(script.src.replace(/\?v=.*$/, "")); } } };
  vm.createContext(sb);
  for (const file of ["js/ui/dom.js", "js/core/script-loader.js", "js/camera/flyby-panel.js", "js/camera/cam-tuner-boot.js", "js/lighting/tuner-boot.js"])
    vm.runInContext(read(file).replace(/^const\b/gm, "var"), sb, { filename: absSrc(file) });
  function install(name, buttonId, openName, closeName) {
    sb[name] = { create() {
      if (beforeCreate) { const run = beforeCreate; beforeCreate = null; run(); }
      const open = () => opened.push(name);
      ids.get(buttonId).onclick = open;
      return { [openName]: open, [closeName]: () => closed.push(name), isOpen: () => false };
    } };
  }
  const camera = sb.CamTunerPanel.create(G), flyby = sb.FlybyPanel.create(G), lighting = sb.LightingTunerDoor.create(G);
  const panel = kind === "camera" ? camera : kind === "lighting" ? lighting : flyby;
  const button = ids.get(kind === "camera" ? "pm-camtune" : kind === "lighting" ? "pm-lighting" : "pm-flyby");
  const open = () => kind === "camera" ? panel.openCamTuner() : kind === "lighting" ? button.onclick() : panel.openFlyby();
  const close = () => kind === "camera" ? panel.closeCamTuner(false) : kind === "lighting" ? panel.closeLightTuner(false) : panel.closeFlyby(false);
  async function settle() { for (let i = 0; i < 24; i++) await Promise.resolve(); }
  async function deliver(fail = false) {
    await settle();
    for (const script of scripts.splice(0)) {
      if (fail) { script.onerror(); continue; }
      if (script.src.startsWith("js/camera/tuner-panel.js")) install("CamTunerEditor", "pm-camtune", "openCamTuner", "closeCamTuner");
      else if (script.src.startsWith("js/lighting/tuner-panel.js")) install("TunerPanel", "pm-lighting", "openLightTuner", "closeLightTuner");
      else install("FlybyEditor", "pm-flyby", "openFlyby", "closeFlyby");
      script.onload();
    }
    await settle();
  }
  function queueRouteChangeAtCreate(route) {
    beforeCreate = () => {
      delayedObserverDelivery = true;
      ids.get(route).hidden = true; ids.get(route).hidden = false;
    };
  }
  function flushObservers() { delayedObserverDelivery = false; for (const callback of delayedObservers.splice(0)) callback(); }
  return { G, ids, button, open, close, settle, deliver, opened, closed, requested, queueRouteChangeAtCreate, flushObservers, delayedObservers };
}

for (const kind of ["camera", "flyby"]) {
  test(`${kind} delayed UI open cannot survive close and resume`, async () => {
    const h = deferredTool(kind); h.button.onclick(); h.close(); h.G.paused = false;
    await h.deliver(); assert.equal(h.opened.length, 0);
  });

  for (const route of ["pmsettings", "pm-panel-visual"]) test(`${kind} pending UI open is cancelled by ${route} hide and reopen`, async () => {
    const h = deferredTool(kind); h.button.onclick();
    // Same-task hide/reopen: checking only the final hidden value is insufficient.
    h.ids.get(route).hidden = true; h.ids.get(route).hidden = false;
    await h.deliver(); assert.equal(h.opened.length, 0);
  });

  test(`${kind} queued route records cancel fulfillment before observer delivery`, async () => {
    const h = deferredTool(kind); h.button.onclick();
    // The real editor is created inside ensure's resolution. A route changes
    // there after loading, but observer delivery has not run when open fulfills.
    h.queueRouteChangeAtCreate("pm-panel-visual");
    await h.deliver();
    assert.equal(h.ids.get("pm-panel-visual").hidden, false, "final visibility alone cannot detect leaving and returning");
    assert.ok(h.delayedObservers.length > 0, "observer callbacks are still withheld at fulfillment");
    assert.equal(h.opened.length, 0, "pending route records must invalidate the UI request immediately");
    h.flushObservers(); await h.settle();
    assert.equal(h.opened.length, 0, "later observer delivery must not revive a cancelled open");
  });

  test(`${kind} only the latest pending open owns the panel`, async () => {
    const h = deferredTool(kind); h.button.onclick(); h.button.onclick();
    await h.deliver(); assert.equal(h.opened.length, 1);
  });

  test(`${kind} cached UI opener keeps cancellation after editor handler replacement`, async () => {
    const h = deferredTool(kind); h.button.onclick(); await h.deliver();
    assert.equal(h.opened.length, 1); const requested = h.requested.length;
    h.close(); h.button.onclick(); h.close(); await h.settle();
    assert.equal(h.opened.length, 1, "cached editor's direct onclick must not bypass the facade");
    h.button.onclick(); await h.settle();
    assert.equal(h.opened.length, 2, "a later intentional cached UI open still works");
    assert.equal(h.requested.length, requested, "successful bundle remains cached");
  });

  test(`${kind} explicit API opens outside Settings remain supported and cancellable`, async () => {
    const h = deferredTool(kind); h.ids.get("pmsettings").hidden = true; h.ids.get("pm-panel-visual").hidden = true;
    h.G.state = "menu"; h.G.paused = false;
    h.open(); h.close(); await h.deliver(); assert.equal(h.opened.length, 0);
    await h.open(); assert.equal(h.opened.length, 1, "API intent does not require the Settings UI");
  });

  test(`${kind} failed delayed load can be retried`, async () => {
    const h = deferredTool(kind); h.button.onclick(); await h.deliver(true);
    assert.equal(h.opened.length, 0); h.button.onclick(); await h.deliver();
    assert.equal(h.opened.length, 1);
    assert.equal(h.requested.length, 4, "both failed files are retried once");
  });
}


for (const kind of ["camera", "flyby", "lighting"]) {
  test(`${kind} door: Settings closing before ensure resolves never opens the panel`, async () => {
    const h = deferredTool(kind);
    h.button.onclick();
    h.ids.get("pmsettings").hidden = true;
    await h.deliver();
    assert.equal(h.opened.length, 0, "a visit that left Settings does not reveal the panel");
  });

  test(`${kind} door: bind does not ensure, and one click fires ensure once`, async () => {
    const h = deferredTool(kind);
    assert.equal(h.requested.length, 0, "create/bind does not load the editor");
    h.button.onclick();
    await h.settle();
    const once = h.requested.slice();
    assert.equal(once.length, kind === "lighting" ? 1 : 2, "one click starts one ensure load");
    await h.deliver();
    assert.equal(h.opened.length, 1, "that one ensure opens the panel");
    assert.deepEqual(h.requested, once, "opening does not start a second load");
  });
}

test("LazyEditorDoor calls ensure once per open and drops the panel if Settings closes first", async () => {
  const observers = new Set();
  class Observer {
    constructor(callback) { this.callback = callback; this.records = []; observers.add(this); }
    observe() {}
    disconnect() { this.records = []; }
    takeRecords() { return this.records.splice(0); }
  }
  const nodes = new Map();
  const make = (id) => {
    let hidden = false;
    const el = {
      id, textContent: "OPEN",
      closest: () => nodes.get("pm-panel-visual"),
      get hidden() { return hidden; },
      set hidden(next) {
        if (hidden === !!next) return;
        hidden = !!next;
        for (const observer of observers) {
          observer.records.push({ attributeName: "hidden" });
          queueMicrotask(() => {
            const records = observer.takeRecords();
            if (records.length) observer.callback(records);
          });
        }
      },
    };
    nodes.set(id, el);
    return el;
  };
  for (const id of ["pmsettings", "pm-panel-visual", "pm-camtune"]) make(id);
  const G = { state: "race", paused: true, $: (id) => nodes.get(id) || null };
  const sb = { MutationObserver: Observer, Log: { warn() {} } };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(read("js/ui/dom.js").replace(/^const\b/m, "var"), sb, { filename: absSrc("js/ui/dom.js") });
  let fires = 0, opened = 0, release = () => {};
  const ensure = () => {
    fires += 1;
    return new Promise((resolve) => { release = () => resolve({ openCamTuner() { opened += 1; } }); });
  };
  const door = sb.LazyEditorDoor.create({ G, button: "pm-camtune", ensure, method: "openCamTuner", settings: "pmsettings" });
  assert.equal(fires, 0, "bind does not call ensure");
  nodes.get("pm-camtune").onclick();
  for (let i = 0; i < 8; i++) await Promise.resolve();
  assert.equal(fires, 1, "one UI open calls ensure once");
  nodes.get("pmsettings").hidden = true;
  for (let i = 0; i < 8; i++) await Promise.resolve();
  release();
  for (let i = 0; i < 8; i++) await Promise.resolve();
  assert.equal(opened, 0, "Settings closed before ensure resolved");
  assert.equal(fires, 1);
  door.cancel();
});

test("the latest delayed tuner UI door owns the shared editor load", async () => {
  const h = deferredTool("camera");
  h.ids.get("pm-camtune").onclick(); h.ids.get("pm-flyby").onclick();
  await h.deliver();
  assert.deepEqual(h.opened, ["FlybyEditor"], "the first tuner must not surface after another door owns the UI");
});

/* ── #10151: one loader, and a copy-and-bake that keeps every key ─────────── */

test("#10151 m2: COPY VALUES then bake round-trips DEFAULT, roll and sway included", () => {
  const sb = { window: null };
  sb.window = sb;
  const D = vm.runInNewContext(read("js/camera/flyby-shots-data.js") + "\nFlybyShotsData.DEFAULT", sb,
    { filename: absSrc("js/camera/flyby-shots-data.js") });
  const def = JSON.parse(JSON.stringify(D));
  assert.ok(def.some((s) => s.roll) && def.some((s) => s.sway), "DEFAULT still carries a roll and a sway to lose");
  const lit = render(parseBlob(FE.toBlob(def)));
  const back = parseLiteral(lit.replace(/^ {2}const DEFAULT = /, "").replace(/;\s*$/, ""));
  assert.deepEqual(JSON.parse(JSON.stringify(back)), def);
  assert.deepEqual([...FE.EXTRA_KEYS], bakeExtraKeys, "the panel and the bake emit the same optional keys");
  const when = { id: "w", dur: 1, ease: "linear", when: { wet: true },
    eye: [{ at: "start", off: 0, x: 0, y: 5 }, { at: "start", off: 0, x: 0, y: 5 }],
    look: [{ at: "start", off: 50, x: 0, y: 1 }, { at: "start", off: 50, x: 0, y: 1 }], fov: [50, 50] };
  assert.deepEqual(parseBlob(FE.toBlob([when]))[0].when, when.when, "when survives COPY VALUES too");
});

test("#10151 m3: the panel's boot loader and the editor's seed are one loader", () => {
  const list = FP.normaliseDurs(goodList());
  list[0].fov = [110, 40];   // clamped on load by both, the same way
  const saved = FP.savedForm(list);
  const viaPanel = panelWith(saved).panel.loadSaved();
  const viaShared = FP.readSaved({ get: (k, d) => (k === "flybyShots" ? saved : d) });
  assert.ok(viaPanel && viaShared, "the saved list loads through both entry points");
  assert.deepEqual(JSON.parse(JSON.stringify(viaShared)), JSON.parse(JSON.stringify(viaPanel)));
  assert.equal(viaShared[0].fov[0], FP.FOV.max);
});

// ---- #10157 m3: a slider drag must not re-plan the whole run per `input` ----
// Live (Monza, tip ea784f32): each editor slider tick ran persist() and a full re-plan
// through __apex.flybyCam on a fresh clone of the list: 12-38 ms median, 100 ms worst.
// A permissive stand-in for any DOM object the panel touches but this test does not read.
const anyEl = () => {
  const vals = new Map();
  return new Proxy(function () {}, {
    get(_t, k) {
      if (vals.has(k)) return vals.get(k);
      if (k === Symbol.toPrimitive) return () => "";
      if (k === Symbol.iterator) return function* () {};
      if (k === "then") return undefined;
      return anyEl();
    },
    set(_t, k, v) { vals.set(k, v); return true; },
    apply() { return anyEl(); },
  });
};
// An element that records its id and listeners, so the test can drive a real row.
const rowEl = (created) => {
  const own = { listeners: {}, addEventListener(t, f) { (own.listeners[t] ||= []).push(f); } };
  const p = new Proxy(own, {
    get(t, k) { return k in t ? t[k] : (t[k] = anyEl()); },
    set(t, k, v) { t[k] = v; return true; },
  });
  created.push(p);
  return p;
};

function dragHarness() {
  let clock = 1000, nextId = 1;
  const timers = new Map();
  const advance = (ms) => {
    const end = clock + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]); clock = Math.max(clock, due[1].at); due[1].fn();
    }
    clock = end;
  };
  const created = [];
  const els = new Map(), $ = (id) => { if (!els.has(id)) els.set(id, anyEl()); return els.get(id); };
  const doc = new Proxy({ createElement: () => rowEl(created) }, { get: (t, k) => (k in t ? t[k] : anyEl()) });
  const saves = [], plans = [];
  const sb = withM4({ Math, JSON, Object, Array, Number, String, isFinite, Date, console, Map, Set, Promise,
    Log: { info() {}, warn() {}, debug() {} }, document: doc,
    performance: { now: () => clock },
    setTimeout: (fn, ms) => { const id = nextId++; timers.set(id, { fn, at: clock + (ms || 0) }); return id; },
    clearTimeout: (id) => { timers.delete(id); } });
  sb.window = sb;
  const winL = {};
  sb.addEventListener = (t, f) => { (winL[t] ||= []).push(f); };
  const pose = (off) => ({ at: "start", off, x: 0, y: 5 });
  const shot = (id) => ({ id, dur: 0.5, ease: "linear", eye: [pose(0), pose(20)], look: [pose(40), pose(60)], fov: [40, 45] });
  sb.FlybySeq = { DEFAULT: [shot("a"), shot("b")] };
  sb.__apex = { flybyCam: (u, list) => { plans.push(JSON.stringify(list)); return null; }, view() {} };
  vm.runInNewContext(read("js/camera/flyby-panel.js").replace(/^const\b/gm, "var"), sb, { filename: absSrc("js/camera/flyby-panel.js") });
  vm.runInNewContext(read("js/camera/flyby-editor.js").replace(/^const\b/gm, "var"), sb, { filename: absSrc("js/camera/flyby-editor.js") });
  const G = new Proxy({ $, els: anyEl(), store: { get: (_k, d) => d, set: (k, v) => { saves.push(v); return true; } },
    snapGameCam() {}, paused: false }, { get: (t, k) => (k in t ? t[k] : anyEl()) });
  const ed = sb.FlybyEditor.create(G);
  $("flyby").hidden = false;                      // isOpen() reads it
  $("fb-rows").dataset = {};                      // buildRows() runs once per host
  ed.openFlyby();
  const row = (id) => created.find((e) => e.id === "fb-in-" + id);
  return { ed, $, row, saves, plans, advance, timers, winL };
}

const dragRow = (h, inp, values, gapMs) => {
  for (const v of values) { inp.value = String(v); inp.oninput(); h.advance(gapMs); }
};

test("a 20-tick slider drag plans at most once per 100 ms and saves once, after it settles", () => {
  const h = dragHarness();
  const inp = h.row("fov0");
  assert.ok(inp && inp.oninput, "the FOV FROM row exists and is wired");
  h.plans.length = 0; h.saves.length = 0;
  const values = Array.from({ length: 20 }, (_, i) => 40 + i);
  dragRow(h, inp, values, 16);                       // ~one tick per frame for 320 ms
  assert.ok(h.plans.length >= 2 && h.plans.length <= 5, "throttled preview while dragging, got " + h.plans.length);
  assert.equal(h.saves.length, 0, "nothing saved mid-drag");
  h.advance(1000);
  assert.equal(h.saves.length, 1, "one save once the drag settles");
  assert.equal(JSON.parse(h.plans.at(-1))[0].fov[0], 59, "the trailing preview flew the last value");
});

test("release (`change`) flushes the pending save and preview at once", () => {
  const h = dragHarness();
  const inp = h.row("eye0-x");
  assert.ok(inp, "the eye x row exists");
  h.plans.length = 0; h.saves.length = 0;
  dragRow(h, inp, [3, 4, 5], 10);
  const before = h.plans.length;
  for (const f of inp.listeners.change || []) f();
  assert.equal(h.saves.length, 1, "the release saved");
  assert.equal(h.plans.length, before + 1, "the release previewed the final value");
  assert.equal(h.timers.size, 0, "nothing left pending");
  h.advance(1000);
  assert.equal(h.saves.length, 1, "no second save after the flush");
});

test("closing mid-drag saves the edit and never previews after the panel is gone", () => {
  const h = dragHarness();
  const inp = h.row("fov1");
  h.plans.length = 0; h.saves.length = 0;
  dragRow(h, inp, [50, 51, 52], 10);
  const before = h.plans.length;
  h.ed.closeFlyby(false);
  assert.equal(h.saves.length, 1, "the pending edit was saved on close");
  h.advance(1000);
  assert.equal(h.plans.length, before, "no preview fired after close");
});

test("a tab closed mid-drag (pagehide) still saves the edit", () => {
  const h = dragHarness();
  const inp = h.row("fov0");
  h.saves.length = 0;
  dragRow(h, inp, [41, 42], 10);
  assert.equal(h.saves.length, 0, "still inside the settle window");
  for (const f of h.winL.pagehide || []) f();
  assert.equal(h.saves.length, 1, "pagehide saved the pending edit");
});

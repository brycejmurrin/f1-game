// The TRACK DESIGNER screen (js/editor/designer.js) and its drawing surface
// (js/editor/canvas.js) booted in a Node VM over the real engine and a minimal
// DOM: init() must build the whole rail without a design loaded (the first
// browser run of the spec died here — a stepper read `design.baseHW` through a
// null), open() restores or randomises, the edits the rail exposes keep the
// verdict coherent, SAVE lands in CustomTracks and Tracks.LIST, and the canvas
// api fits a view and routes a keyboard nudge back as a lattice-aligned edit.
// The browser spec (tests/specs/track-designer.spec.js, modes) proves the same
// screen on a real page; this is the 300 ms version that runs on every edit.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { bootEditor, read, plain, ellipse, design } from "../helpers/editor-vm.mjs";
import { gameSource } from "../helpers/game-source.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { seedNativeDownload } from "../helpers/seed-native-download.mjs";

const SCREEN_FILES = ["js/editor/followup-tools.js", "js/ui/dom.js", "js/data/settings-defaults.js", "js/ui/scale.js", "js/editor/scenery-preview.js", "js/editor/canvas.js", "js/editor/elev-presets.js", "js/editor/zones.js", "js/editor/profile.js", "js/editor/scenery-panel.js", "js/editor/selection-panel.js", "js/editor/bridge-panel.js", "js/editor/workspace.js", "js/editor/designer-share-card.js", "js/editor/designer.js"];

function bootScreen(stored = {}) {
  const vmx = bootEditor(stored);
  const { ctx } = vmx;
  const dom = makeDom({ tagFor: (id) => (id === "trackdesigner" ? "dialog" : id === "td-close" ? "button" : "div") });
  // What the browser gives the screen and the mini DOM does not: a 2D context
  // (every call a no-op), text nodes, the timers the screen debounces with.
  const noop2d = new Proxy({}, { get: (t, k) => (k === "measureText" ? (s) => ({ width: String(s).length * 6 }) : () => {}), set: () => true });
  const mkEl = dom.document.createElement;
  dom.document.createElement = (tag) => {
    const el = mkEl(tag);
    if (String(tag).toLowerCase() === "canvas") { el.getContext = () => noop2d; el._rect = { left: 0, top: 0, right: 640, bottom: 400, width: 640, height: 400 }; }
    return el;
  };
  // A text node the mini DOM's selector walk can step over (it iterates `children`).
  dom.document.createTextNode = (s) => ({ nodeType: 3, tagName: "#text", textContent: String(s), children: [], dataset: {}, classList: { contains: () => false }, getAttribute: () => null, hasAttribute: () => false });
  ctx.document = dom.document;
  ctx.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  ctx.queueMicrotask = (fn) => Promise.resolve().then(fn);
  ctx.setTimeout = setTimeout; ctx.clearTimeout = clearTimeout;
  ctx.devicePixelRatio = 1;
  // The window listeners the screen registers (the foot's `resize` re-seat); fired by `fire(type)`.
  const listeners = new Map();
  ctx.addEventListener = (type, fn) => { (listeners.get(type) || listeners.set(type, []).get(type)).push(fn); };
  const fire = (type, ev = { type }) => { for (const fn of listeners.get(type) || []) fn(ev); };
  for (const f of SCREEN_FILES) vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  const G = { soundOn: false, trackIdx: 0, resetRaceDraft() {} };   // the real one: wireStaging below
  const clicks = [];
  for (const id of ["mb-race", "mb-tt"]) dom.byId(id).addEventListener("click", () => clicks.push(id));
  dom.byId("mb-race").click = () => clicks.push("mb-race");
  dom.byId("mb-tt").click = () => clicks.push("mb-tt");
  return Object.assign(vmx, { dom, G, clicks, fire, D: ctx.TrackDesigner, DC: ctx.DesignerCanvas, root: dom.byId("trackdesigner") });
}

// The normal editor store keeps object references; SAVE mutating a cached draft
// can therefore hide stale bytes on disk. Exercise the real store and reboot
// from its serialized localStorage, with the autosave debounce driven by hand.
function bootPersistedScreen(disk = new Map()) {
  const b = bootScreen(), captured = b.ctx.GameStore.store;
  let blocked = false, timerId = 0;
  const timers = new Map();
  b.ctx.setTimeout = (fn, ms) => { timers.set(++timerId, { fn, ms }); return timerId; };
  b.ctx.clearTimeout = (id) => timers.delete(id);
  b.ctx.localStorage = {
    get length() { return disk.size; },
    key: (i) => [...disk.keys()][i] || null,
    getItem: (k) => disk.get(k) ?? null,
    setItem(k, v) {
      if (blocked) { const e = new Error("full"); e.name = "QuotaExceededError"; throw e; }
      disk.set(k, String(v));
    },
    removeItem: (k) => disk.delete(k),
  };
  for (const f of ["js/career/save-migrate.js", "js/core/store.js"]) {
    vm.runInContext(read(f).replace(/^const\b/gm, "var"), b.ctx, { filename: absSrc(f) });
  }
  const store = b.ctx.GameStore.store;
  // CustomTracks captured its store at eval; retain that reference while using
  // the real store's serialization, cache and durability results underneath.
  for (const k of ["get", "set", "write", "rawDel"]) captured[k] = store[k].bind(store);
  return Object.assign(b, {
    disk,
    blockWrites: (v) => { blocked = v; },
    flushDraft() {
      const draft = [...timers.values()].find((t) => t.ms === 600);
      assert.ok(draft, "an edit scheduled the draft autosave");
      draft.fn();
    },
  });
}

test("workspace remembers each mode and tab, reveals stamp controls, and routes persistent checks", async () => {
  const b = bootScreen(); openGreen(b);
  const rail = b.root.querySelector(".td-rail");
  const fold = walk(b.root).find((e) => e.tagName === "DETAILS" && e._label && e._label.textContent === "CORNERS");
  assert.equal(fold.open, false, "unused stamp parameters begin collapsed");
  b.D.setTool("corner"); assert.equal(fold.open, true, "choosing a stamp reveals its parameters");
  rail.scrollTop = 180;
  b.D.setMode("elevation"); rail.scrollTop = 85;
  b.D.showPane("library"); rail.scrollTop = 20;
  b.D.showPane("design"); assert.equal(rail.scrollTop, 85);
  b.D.setMode("edit"); assert.equal(rail.scrollTop, 180);
  const before = plain(b.D.state().design);
  const checks = walk(b.root).find((e) => e.dataset.role === "checks-summary");
  assert.match(checks.textContent, /CHECKS/);
  checks.click(); await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(b.D.state().mode, "test");
  assert.deepEqual(plain(b.D.state().design), before, "navigation never edits the circuit");
  const menu = walk(b.root).find((e) => e.dataset.role === "file-menu");
  menu.open = true;
  menu.dispatchEvent({ type: "keydown", key: "Escape" });
  assert.equal(menu.open, false); assert.equal(b.D.isOpen(), true, "Escape closes just the file menu");
  menu.open = true;
  menu.dispatchEvent({ type: "cancel" });
  assert.equal(menu.open, false, "gamepad Back closes just the file menu too");
  assert.equal(b.D.isOpen(), true);
});

test("workspace keeps validation failures reachable when save is blocked", () => {
  const b = bootScreen(); shortLoop(b);
  b.D.setMode("edit");
  const checks = walk(b.root).find((e) => e.dataset.role === "checks-summary");
  assert.equal(checks.disabled, false, "blocked save must not disable the review action");
  assert.match(checks.textContent, /TO FIX/);
  checks.click();
  assert.equal(b.D.state().mode, "test");
  assert.equal(b.root.querySelector('[aria-label="Design checks"]').parentNode.hidden, false);
});

test("init() builds the rail before any design exists; open() randomises a green loop; close() hides", async () => {
  const b = bootScreen();
  assert.equal(b.D.init(b.G, { custom: b.C, root: b.root }), true, "init builds into the shell dialog");
  assert.equal(b.root.hidden, false, "the shell dialog stays as the shell left it (hidden is the open flag, flipped by open())");
  assert.equal(b.dom.byId("td-close").hidden, false, "the shell's close control is adopted and shown");
  assert.ok(b.root.querySelector(".td-body"), "body built");
  assert.ok(b.root.querySelector(".td-foot"), "foot built");
  assert.equal(b.D.isOpen(), false);
  b.D.open();
  assert.equal(b.D.isOpen(), true);
  let st = b.D.state();
  assert.ok(st.design && st.design.pts.length >= 8, "open() with no draft randomises a loop");
  assert.equal(b.D.randomise(7), true, "seed 7 finds a loop the validator accepts");
  const v = b.D.preview();
  assert.equal(v.ok, true, "the engine-built preview is green: " + v.issues.map((i) => i.code + ":" + i.level).join(","));
  st = b.D.state();
  assert.equal(st.pending, false);
  assert.ok(st.lengthM >= 2500 && st.lengthM <= 7000, "lap length in bounds: " + st.lengthM);
  assert.ok(st.design.pts.every((p) => Number.isInteger(p[0] * 4) && Number.isInteger(p[1] * 4)), "lattice");
  const again = b.D.randomise(7); b.D.preview();
  assert.equal(again, true);
  assert.deepEqual(plain(b.D.state().design.pts), plain(st.design.pts), "deterministic per seed");
  b.D.close();
  assert.equal(b.D.isOpen(), false);
  assert.equal(b.root.hidden, true);
  assert.ok(b.C.draft(), "a draft is autosaved on close");
});

test("a fresh open leaves no UNDO entry of the blank design", () => {
  const b = bootScreen();
  b.D.init(b.G, { custom: b.C, root: b.root });
  b.D.open();
  assert.equal(b.D.state().undo, 0, "nothing to undo on a fresh open");
  assert.equal(b.D.undo(), false);
});

test("UNDO keeps a country change (it is not an undoable edit, like the name)", () => {
  const b = bootScreen();
  b.D.init(b.G, { custom: b.C, root: b.root });
  b.D.open(); b.D.randomise(7);
  b.D.setTool("corner"); assert.equal(b.D.applyStamp(3, 3), true);
  const sel = walk(b.root).find((e) => e.tagName === "SELECT" && e.getAttribute("aria-label") === "Country");
  sel.value = "Japan"; sel.dispatchEvent({ type: "change" });
  const country = b.D.state().design.country;
  assert.ok(country, "the country was set");
  assert.equal(b.D.undo(), true);
  assert.equal(b.D.state().design.country, country, "UNDO leaves the country alone");
});

test("the rail's edits: stamp, undo/redo, reverse, start, delete floor, theme, width, name", () => {
  const b = bootScreen();
  b.D.init(b.G, { custom: b.C, root: b.root });
  b.D.open(); b.D.randomise(7); b.D.preview();
  const p0 = plain(b.D.state().design.pts), u0 = b.D.state().undo;
  b.D.setTool("corner");
  assert.equal(b.D.applyStamp(3, 3), true, "a CORNER stamps after point 4");
  const p1 = plain(b.D.state().design.pts);
  // The loop changed (a 60 m / 90° arc after point 4 and its rejoin); the count
  // need not grow — a stamp that pushes past 200 points thins the untouched
  // remainder (TrackStamps.splice), which is the cap's design.
  assert.notDeepEqual(p1, p0, "the stamp changed the loop");
  assert.deepEqual(p1.slice(0, 4), p0.slice(0, 4), "…downstream of the anchor only");
  assert.equal(b.D.state().undo, u0 + 1);
  assert.equal(b.D.undo(), true);
  assert.deepEqual(plain(b.D.state().design.pts), p0);
  assert.equal(b.D.state().redo, 1);
  assert.equal(b.D.redo(), true);
  assert.deepEqual(plain(b.D.state().design.pts), p1);
  b.D.undo();
  const before = b.D.state().design.pts;
  assert.equal(b.D.reverse(), true);
  const rev = plain(b.D.state().design.pts);
  assert.deepEqual(rev[0], plain(before[0]), "REVERSE keeps the start point");
  assert.deepEqual(rev[1], plain(before[before.length - 1]), "…and walks the loop the other way");
  assert.equal(b.D.setStart(5), true);
  assert.deepEqual(plain(b.D.state().design.pts[0]), rev[5], "START HERE rotates the chosen point to index 0");
  assert.equal(b.D.setStart(0), false, "the start itself is refused");
  assert.equal(b.D.setTheme("alpine"), true);
  assert.equal(b.D.state().design.theme, "alpine");
  assert.equal(b.D.setTheme("nope"), false);
  assert.equal(b.D.setWidth(9), true);
  assert.equal(b.D.state().design.baseHW, 8, "width clamps to the registry's cap");
  b.D.setName("my  test!! loop that is far too long for the cap");
  assert.equal(b.D.state().design.name, b.C.sanitizeName("my  test!! loop that is far too long for the cap"));
  // delete down to the floor, then one more is refused
  let n = b.D.state().design.pts.length;
  while (n > b.C.LIMITS.ptsMin && b.D.deletePoint(n - 1)) n = b.D.state().design.pts.length;
  assert.equal(n, b.C.LIMITS.ptsMin);
  assert.equal(b.D.deletePoint(0), false, "the point floor holds");
});

test("SAVE lands in CustomTracks + Tracks.LIST (same geometry updates, never duplicates); RACE presses the title door", () => {
  const b = bootScreen();
  b.D.init(b.G, { custom: b.C, root: b.root });
  b.D.open(); b.D.randomise(23); b.D.preview();
  const base = b.Tracks.LIST.length;
  const r = b.D.save();
  assert.equal(r.ok, true, "save: " + JSON.stringify(r));
  assert.match(r.id, /^custom-[0-9a-f]{8}$/);
  assert.equal(b.Tracks.LIST.length, base + 1);
  const t = b.Tracks.LIST[b.Tracks.LIST.length - 1];
  assert.equal(t.id, r.id); assert.equal(t.custom, true);
  assert.ok((t.turns || []).length >= 3, "baked turns");
  assert.equal(typeof t.scenery, "function", "the theme's inline scenery closure rides the def");
  assert.deepEqual(plain(b.D.state().library), [r.id]);
  b.D.save();
  assert.equal(b.Tracks.LIST.filter((x) => x.custom).length, 1, "re-saving the same geometry updates");
  assert.equal(b.D.race("tt"), true);
  assert.equal(b.D.isOpen(), false, "RACE closes the screen");
  assert.deepEqual(b.clicks, ["mb-tt"], "…and presses the TIME TRIAL door");
  assert.equal(b.Tracks.LIST[b.G.trackIdx].id, r.id, "the façade's trackIdx points at the saved circuit");
});

test("a freehand stroke closes into a valid loop", () => {
  const b = bootScreen();
  b.D.init(b.G, { custom: b.C, root: b.root });
  b.D.open();
  const path = [];
  for (let i = 0; i < 160; i++) { const t = i / 160 * Math.PI * 2; path.push([Math.cos(t) * 700, Math.sin(t) * 420 + 60 * Math.sin(3 * t)]); }
  assert.equal(b.D.freehand(path), true);
  const v = b.D.preview();
  assert.ok(v.tr, "the engine built the drawn loop");
  assert.ok(v.tr.total > 3000, "≈ the drawn perimeter: " + v.tr.total);
  assert.equal(b.D.freehand([[0, 0], [1, 1]]), false, "two points are not a loop");
});

test("a long freehand stroke is thinned to at most ptsMax points before it commits (#10643 E3)", () => {
  const b = bootScreen();
  b.D.init(b.G, { custom: b.C, root: b.root });
  b.D.open();
  // A 3 km-radius circle with a 40-lobe ripple: ~19 km of stroke that one RDP pass at 2 m leaves over the cap.
  const path = [];
  for (let i = 0; i < 4000; i++) { const t = i / 4000 * Math.PI * 2, r = 3000 + 40 * Math.sin(40 * t); path.push([Math.cos(t) * r, Math.sin(t) * r]); }
  assert.equal(b.D.freehand(path), true);
  const n = b.D.state().design.pts.length, max = b.C.LIMITS.ptsMax;
  assert.ok(n <= max && n >= b.C.LIMITS.ptsMin, "the drawn loop has " + n + " points (cap " + max + ")");
});

test("share out / in: a code, a link and an exported file all load back as the same design; a #track= link opens the screen", async () => {
  const b = bootScreen();
  b.D.init(b.G, { custom: b.C, root: b.root });
  b.D.open(); b.D.randomise(7); b.D.preview();
  const pts = plain(b.D.state().design.pts), id = b.C.sanitize(b.D.state().design).id;
  const code = await b.D.shareCode();
  assert.match(code, /^APXT1\.[pz]\./, "an APXT1 share code");
  assert.equal(b.D.state().lastCode, code);
  const env = await b.D.exportEnvelope();
  assert.equal(env.format, b.CD.FILE_FORMAT); assert.equal(env.code, code); assert.ok(env.design && env.design.pts.length === pts.length);
  // SHARE copies the link (the clipboard is stubbed) and parks it in the SHARE CODE field.
  const written = [];
  b.ctx.ApexClipboard = { write: async (t) => { written.push(t); return true; } };
  const url = await b.D.share();
  assert.equal(url, b.CD.shareUrl(code));
  assert.deepEqual(plain(written), [url]);
  assert.equal(msgText(b), "Share link copied", "no character-count noise in the status");
  // Three ways in, each a different design first so the load is visible.
  for (const text of [code, url, JSON.stringify(env)]) {
    b.D.randomise(99); b.D.preview();
    assert.notDeepEqual(plain(b.D.state().design.pts), pts);
    assert.equal(await b.D.loadFrom(text), true, "loads from " + text.slice(0, 12));
    assert.deepEqual(plain(b.D.state().design.pts), pts);
    assert.equal(b.C.sanitize(b.D.state().design).id, id, "the content id survives the round trip");
  }
  // A file carrying BOTH loads its design, not its (possibly older or poorer) code (#6871 R6).
  b.D.randomise(41); b.D.preview();
  const other = plain(b.D.state().design);
  assert.notDeepEqual(other.pts, pts);
  assert.equal(await b.D.loadFrom(JSON.stringify(Object.assign({}, env, { design: other }))), true);
  assert.deepEqual(plain(b.D.state().design.pts), other.pts, "the design wins over the code");
  // An unusable design falls back to the code.
  b.D.randomise(99); b.D.preview();
  assert.equal(await b.D.loadFrom(JSON.stringify(Object.assign({}, env, { design: { pts: [] } }))), true);
  assert.deepEqual(plain(b.D.state().design.pts), pts, "a design sanitize refuses falls back to the code");
  assert.equal(await b.D.loadFrom("APXT1.p.not-a-code"), false, "a bad code is refused, not thrown");
  assert.equal(await b.D.loadFrom("{\"format\":\"other\"}"), false, "a foreign file is refused");
  assert.equal(await b.D.loadFrom(""), false);
  // The boot path: CustomTracks.consumeTrackHash() reads location, loads the
  // bundle (already loaded here), opens the design and strips the fragment.
  b.D.close();
  b.D.randomise(5); b.D.preview();
  const replaced = [];
  // game.js hands CustomTracks the lazy loader; here the bundle is already in
  // the VM, so the loader just reports it present (ensureEditor's seam).
  b.ctx.ApexRoster = { LAZY_EDITOR: ["js/editor/designer.js"], LAZY_EDITOR_EDGES: [] };
  b.C.create(b.G, { load: async () => true });
  b.ctx.location = { hash: "#track=" + code, pathname: "/", search: "?x=1" };
  b.ctx.history = { state: null, replaceState: (st, t, u) => replaced.push(u) };
  assert.equal(await b.C.consumeTrackHash(), true);
  assert.equal(b.D.isOpen(), true, "the designer opened on the shared design");
  assert.deepEqual(plain(b.D.state().design.pts), pts);
  assert.deepEqual(plain(replaced), ["/?x=1"], "the fragment is stripped, the query kept");
  b.ctx.location = { hash: "", pathname: "/", search: "" };
  assert.equal(await b.C.consumeTrackHash(), false, "no link, no-op");
  b.ctx.location = { hash: "#track=APXT1.p.garbage", pathname: "/", search: "" };
  assert.equal(await b.C.consumeTrackHash(), false, "a bad link is refused and still stripped");
  assert.equal(replaced.length, 2);
});

test("the terrain material knob: desert and alpine presets name it, shipped defs carry only the allowlisted ones", () => {
  const b = bootScreen();
  assert.equal(b.T.defFields("alpine").terrainMat, "SNOW");
  assert.equal(b.T.defFields("oasis").terrainMat, "SAND");
  assert.equal(b.T.defFields("desertnight").terrainMat, "SAND");
  assert.equal("terrainMat" in b.T.defFields("parkland"), false);
  // Shipped circuits that name their ground: Sakhir's sand and gravel infield,
  // the paved street verges of Singapore, Monaco, Baku (#7704), Jeddah and
  // Vegas (#7912).
  const SHIPPED = { bahrain: "SAND", vegas: "CONCRETE", jeddah: "CONCRETE", singapore: "CONCRETE", monaco: "CONCRETE", baku: "CONCRETE" };
  for (const t of b.Tracks.LIST) if (!t.custom) assert.equal(t.terrainMat, SHIPPED[t.id], t.id + " terrainMat");
  const def =b.ctx.TrackDef.fromRaw(Object.assign({ id: "t", name: "T", gp: "T", country: "", lengthKm: 4, path: { len: 4000, pts: [[0, 0], [100, 0], [100, 100], [0, 100]] }, baseHW: 7, theme: "green", pal: {}, terrainMat: "SNOW" }));
  assert.equal(def.terrainMat, "SNOW");
  const bad = b.ctx.TrackDef.fromRaw(Object.assign({ id: "t2", name: "T", gp: "T", country: "", lengthKm: 4, path: { len: 4000, pts: [[0, 0], [100, 0], [100, 100], [0, 100]] }, baseHW: 7, theme: "green", pal: {}, terrainMat: "LAVA" }));
  assert.equal("terrainMat" in bad, false, "only SAND / SNOW / CONCRETE are honoured");
});

test("DesignerCanvas: fit() frames the loop; an arrow nudge comes back as a lattice-aligned edit", () => {
  const b = bootScreen();
  const canvas = b.dom.document.createElement("canvas");
  const changes = [];
  const cv = b.DC.create(canvas, { onChange: (pts, kind) => changes.push({ pts, kind }), onBegin: () => changes.push({ begin: true }) });
  const pts = [[0, 0], [100, 0], [100.125, 60.3], [0, 60]];
  cv.setPoints(pts);
  const v = cv.view();
  assert.equal(v.w, 640); assert.equal(v.h, 400);
  assert.ok(Math.abs(v.cx - 50) < 1 && Math.abs(v.cz - 30) < 1, "centred on the loop: " + JSON.stringify(v));
  assert.ok(v.scale > 3 && v.scale < 6, "scaled to fit 100 m into 640 px with margin: " + v.scale);
  cv.setSelection(2, -1);
  b.dom.dispatch(canvas, { type: "keydown", key: "ArrowLeft", shiftKey: true, preventDefault() {} });
  assert.equal(changes.length, 2);
  assert.deepEqual(plain(changes[0]), { begin: true });
  assert.equal(changes[1].kind, "nudge", "a keyboard nudge (the designer folds a run of them into one UNDO)");
  assert.deepEqual(plain(changes[1].pts[2]), [110.25, 60.25], "10 m left on the map (world +x), snapped to the 0.25 m lattice");
  assert.deepEqual(pts[2], [100.125, 60.3], "the array it was handed is untouched");
  cv.setBuilt(null); cv.setIssues([]); cv.render(); cv.zoom(2);
  assert.ok(cv.view().scale > v.scale);
});

// ── 2026-10-01 review fixes ────────────────────────────────────────────────
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);
/** The point at arc fraction f along a closed control polygon. */
function pointAt(pts, f) {
  const N = pts.length, c = [0];
  for (let i = 0; i < N; i++) { const a = pts[i], b = pts[(i + 1) % N]; c.push(c[i] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
  const x = (((f % 1) + 1) % 1) * c[N];
  let i = 0; while (i < N - 1 && c[i + 1] < x) i++;
  const t = (x - c[i]) / ((c[i + 1] - c[i]) || 1), a = pts[i], b = pts[(i + 1) % N];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}
/** The point at fraction f of the lap the ENGINE builds from pts: the frame banks, elevations, bridges and props are read in. */
function builtAt(b, pts, f) {
  const tr = b.ctx.TrackValidate.build(Object.assign({ name: "T", seed: 7, theme: "parkland", baseHW: 7 }, { pts })).tr;
  const x = (((f % 1) + 1) % 1) * tr.n, i = Math.floor(x) % tr.n, j = (i + 1) % tr.n, t = x - Math.floor(x);
  return [tr.px[i] + (tr.px[j] - tr.px[i]) * t, tr.pz[i] + (tr.pz[j] - tr.pz[i]) * t];
}
/** The point at control INDEX fraction u (what applyHwZones keys on). */
function pointAtIndex(pts, u) {
  const N = pts.length, x = u * N, i = Math.min(N - 1, Math.floor(x)), t = x - i, a = pts[i], b = pts[(i + 1) % N];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}
const samePlace = (p, q, tol, what) => assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1]) <= tol, `${what}: ${p} vs ${q}`);
const ZONES = {
  hwZones: [{ s0: 0.2, s1: 0.3, hw: 6, ease: 0.025 }],
  bankZones: [{ frac: 0.4, angleDeg: 12, widthM: 120 }, { frac: 0.05, angleDeg: -6, widthM: 80 }],
  elevations: [{ s: 0.25, halfM: 100, rise: 3 }],
  bridges: [{ s: 0.6, halfM: 120, rise: 6 }],
};
function openGreen(b, seed = 7) { b.D.init(b.G, { custom: b.C, root: b.root }); b.D.open(); b.D.randomise(seed); b.D.preview(); return plain(b.D.state().design); }
const msgText = (b) => b.root.querySelector(".td-msg").textContent;

test("leaving DESIGN for MY CIRCUITS or HOW TO clears the mode hint; a real message survives (#11128)", () => {
  const b = bootScreen();
  openGreen(b, 7);
  b.D.setMode("scenery");
  assert.ok(msgText(b).includes("LIVE SCENERY"), msgText(b));
  b.D.showPane("library");
  assert.ok(!msgText(b).includes("LIVE SCENERY"), "MY CIRCUITS keeps the scenery hint: " + msgText(b));
  b.D.showPane("design"); b.D.setMode("elevation");
  b.D.showPane("howto");
  assert.ok(!msgText(b).includes("ELEVATION"), msgText(b));
  b.D.showPane("design");
  b.root.querySelector(".td-msg").textContent = "";
  b.D.setMode("scenery");
  b.D.save();
  const saved = msgText(b);
  assert.ok(saved && !saved.includes("LIVE SCENERY"), "SAVE reports: " + saved);
  b.D.showPane("library");
  assert.equal(msgText(b), saved, "a non-hint message stays across the pane switch");
  // A CHECKS count change appends to the hint and keeps it a hint (#11128 review).
  b.D.showPane("design"); b.D.setMode("edit"); b.D.setMode("scenery");
  b.D.setWidth(4); b.D.preview();
  assert.ok(/LIVE SCENERY.*CHECKS: /.test(msgText(b)), msgText(b));
  b.D.showPane("library");
  assert.ok(!msgText(b).includes("LIVE SCENERY"), msgText(b));
});

test("RANDOMISE that finds no green loop leaves the current design alone", () => {
  const b = bootScreen();
  openGreen(b, 7);
  const before = plain(b.D.state().design);
  const undo = b.D.state().undo;
  // TrackRandom is frozen; swap the global the designer resolves at call time.
  const real = b.ctx.TrackRandom;
  b.ctx.TrackRandom = Object.assign({}, real, {
    generateValid: () => ({ ok: false, pts: before.pts, seed: 99 }),
  });
  try {
    assert.equal(b.D.randomise(99), false);
    assert.deepEqual(plain(b.D.state().design), before, "failed RANDOMISE must not commit a RED candidate");
    assert.equal(b.D.state().undo, undo, "no history entry on refusal");
    assert.ok(String(msgText(b)).includes("No clean loop"), msgText(b));
  } finally {
    b.ctx.TrackRandom = real;
  }
});

test("REVERSE and START HERE carry every zone type to the same place on the loop; a bank keeps its angle (sign included)", () => {
  const b = bootScreen();
  const d0 = Object.assign(openGreen(b), plain(ZONES));
  b.D.load(d0);
  assert.equal(b.D.reverse(), true);
  const r = b.D.state().design;
  near(r.bankZones[0].frac, 0.6, 1e-12, "bank frac → 1 − frac"); near(r.bankZones[1].frac, 0.95, 1e-12, "bank frac → 1 − frac");
  assert.deepEqual([r.bankZones[0].angleDeg, r.bankZones[1].angleDeg, r.bankZones[0].widthM], [12, -6, 120], "angleDeg is never negated (its sign is not the camber side — mesh.js reads that off curvature)");
  for (const z of r.bankZones) assert.deepEqual(Object.keys(z).sort(), ["angleDeg", "frac", "widthM"], "no stray s0/s1/angle on a bank");
  near(r.hwZones[0].s0, 0.7, 1e-12, "hw s0 = 1 − s1"); near(r.hwZones[0].s1, 0.8, 1e-12, "hw s1 = 1 − s0");
  near(r.elevations[0].s, 0.75, 1e-12, "elevation"); near(r.bridges[0].s, 0.4, 1e-12, "bridge");
  for (const [f, g] of [[0.4, r.bankZones[0].frac], [0.25, r.elevations[0].s], [0.6, r.bridges[0].s], [0.2, r.hwZones[0].s1]]) samePlace(pointAt(d0.pts, f), pointAt(r.pts, g), 1e-6, "the reversed loop's zone sits where it was");
  const before = plain(r);
  assert.equal(b.D.setStart(5), true);
  const s = b.D.state().design;
  const L = (p) => { let t = 0; for (let i = 0; i < p.length; i++) { const a = p[i], c = p[(i + 1) % p.length]; t += Math.hypot(c[0] - a[0], c[1] - a[1]); } return t; };
  let upto = 0; for (let k = 0; k < 5; k++) { const a = before.pts[k], c = before.pts[k + 1]; upto += Math.hypot(c[0] - a[0], c[1] - a[1]); }
  const sh = upto / L(before.pts), w = (v) => ((v % 1) + 1) % 1;
  assert.equal(s.bankZones[1].angleDeg, -6);
  near(s.hwZones[0].s0, w(before.hwZones[0].s0 - sh), 1e-12, "hw s0");
  for (const [f, g] of [[before.bankZones[0].frac, s.bankZones[0].frac], [before.elevations[0].s, s.elevations[0].s], [before.bridges[0].s, s.bridges[0].s]]) samePlace(builtAt(b, before.pts, f), builtAt(b, s.pts, g), 0.5, "START HERE leaves the zone on its built road");
  for (const [f, g] of [[before.hwZones[0].s0, s.hwZones[0].s0], [before.hwZones[0].s1, s.hwZones[0].s1]]) samePlace(pointAt(before.pts, f), pointAt(s.pts, g), 1e-6, "START HERE moves the line, not the zones");
  // …and the engine's hwZone window (control INDEX fractions, via toRaw) lands
  // on that same place: the arc → index mapping is exact, not equal-spacing algebra.
  const it = b.C.sanitize(s), raw = b.C.toRaw(it);
  samePlace(pointAtIndex(it.pts, raw.hwZones[0].s0), pointAt(it.pts, it.hwZones[0].s0), 1e-6, "toRaw s0");
  samePlace(pointAtIndex(it.pts, raw.hwZones[0].s1), pointAt(it.pts, it.hwZones[0].s1), 1e-6, "toRaw s1");
  samePlace(pointAt(before.pts, before.hwZones[0].s0), pointAtIndex(it.pts, raw.hwZones[0].s0), 0.25, "end to end, within the u16 fraction grid");
});

test("an insert / delete / stamp keeps zones before the edit at their distance from the start, after it at their distance to the finish", () => {
  const b = bootScreen();
  const d0 = openGreen(b);
  const N = d0.pts.length;
  const cum = (p) => { const c = [0]; for (let i = 0; i < p.length; i++) { const a = p[i], q = p[(i + 1) % p.length]; c.push(c[i] + Math.hypot(q[0] - a[0], q[1] - a[1])); } return c; };
  const c0 = cum(d0.pts), L0 = c0[N];
  const i = Math.floor(N / 2);
  // one zone well before point i, one well after, one on the segment the delete removes
  const fBefore = c0[2] / L0, fAfter = c0[N - 2] / L0, fInside = (c0[i - 1] + c0[i]) / 2 / L0;
  b.D.load(Object.assign({}, d0, { elevations: [{ s: fBefore, halfM: 60, rise: 2 }, { s: fAfter, halfM: 60, rise: 2 }, { s: fInside, halfM: 60, rise: 2 }], bankZones: [{ frac: fAfter, angleDeg: 10, widthM: 100 }] }));
  assert.equal(b.D.deletePoint(i), true);
  const d1 = b.D.state().design;
  assert.equal(d1.elevations.length, 2, "the zone on the edited span is dropped");
  samePlace(builtAt(b, d1.pts, d1.elevations[0].s), builtAt(b, d0.pts, fBefore), 0.5, "before the edit: same built road");
  near(d1.bankZones[0].frac, d1.elevations[1].s, 1e-12, "banks ride the same map");
  samePlace(builtAt(b, d1.pts, d1.elevations[1].s), builtAt(b, d0.pts, fAfter), 0.5, "…so it is still on the same piece of road");
  // A stamp after point 3 replaces road downstream of it (and, past 200
  // points, RDP-thins the untouched tail at 1 m): the zones hold their place.
  b.D.setTool("corner");
  assert.equal(b.D.applyStamp(3, 3), true);
  const d2 = b.D.state().design;
  assert.equal(d2.bankZones.length, 1);
  samePlace(builtAt(b, d2.pts, d2.bankZones[0].frac), builtAt(b, d0.pts, fAfter), 1.5, "a stamp upstream does not slide a zone off its corner");
  samePlace(builtAt(b, d2.pts, d2.elevations[0].s), builtAt(b, d0.pts, fBefore), 0.5, "…nor one before the anchor");
  // An insert — a tap on the road at the middle of the loop's longest segment
  // (after the stamp, before the finish zone) on the designer's own canvas
  // (its view is fit()'s: the loop's box × 0.82 in 640 × 400).
  b.D.load(d2);
  let k = 20;
  for (let m = 20; m < d2.pts.length - 20; m++) if (Math.hypot(d2.pts[m + 1][0] - d2.pts[m][0], d2.pts[m + 1][1] - d2.pts[m][1]) > Math.hypot(d2.pts[k + 1][0] - d2.pts[k][0], d2.pts[k + 1][1] - d2.pts[k][1])) k = m;
  const xs = d2.pts.map((p) => p[0]), zs = d2.pts.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
  const sc = Math.min(640 / Math.max(60, x1 - x0), 400 / Math.max(60, z1 - z0)) * 0.82;
  const mid = [(d2.pts[k][0] + d2.pts[k + 1][0]) / 2, (d2.pts[k][1] + d2.pts[k + 1][1]) / 2];
  const at = { clientX: ((x0 + x1) / 2 - mid[0]) * sc + 320, clientY: ((z0 + z1) / 2 - mid[1]) * sc + 200, pointerId: 9 };
  const canvas = b.root.querySelector("canvas");
  b.D.setTool("select");
  // Zoom in around the tap (the world point under the pointer stays put) so
  // the 24 px handle radius no longer covers the road between the points.
  b.dom.dispatch(canvas, Object.assign({ type: "wheel", deltaY: -2000 }, at));
  b.dom.dispatch(canvas, Object.assign({ type: "pointerdown" }, at));
  b.dom.dispatch(canvas, Object.assign({ type: "pointerup" }, at));
  const d3 = b.D.state().design;
  assert.equal(d3.pts.length, d2.pts.length + 1, "the tap inserted a point");
  samePlace(builtAt(b, d3.pts, d3.bankZones[0].frac), builtAt(b, d2.pts, d2.bankZones[0].frac), 0.5, "an insert upstream leaves a downstream zone in place");
  samePlace(builtAt(b, d3.pts, d3.elevations[0].s), builtAt(b, d2.pts, d2.elevations[0].s), 0.5, "…and an upstream one");
});

test("a stamp over a span that wraps the start line, and deleting point 0, keep every zone on its road (WP-G1)", () => {
  const b = bootScreen();
  const d0 = openGreen(b);
  const N = d0.pts.length;
  const cum = (p) => { const c = [0]; for (let i = 0; i < p.length; i++) { const a = p[i], q = p[(i + 1) % p.length]; c.push(c[i] + Math.hypot(q[0] - a[0], q[1] - a[1])); } return c; };
  const c0 = cum(d0.pts), L0 = c0[N], f = (k) => c0[k] / L0;
  const a = Math.floor(N / 3), m = Math.floor(N / 2), z = Math.floor((2 * N) / 3);
  const zones = { bankZones: [{ frac: f(m), angleDeg: 8, widthM: 100 }], bridges: [{ s: f(z), halfM: 60, rise: 6 }], elevations: [{ s: f(a), halfM: 60, rise: 2 }],
    props: [{ kind: "trees", s: f(m + 2), side: 1 }] };
  const loaded = Object.assign({}, d0, zones);
  b.D.load(loaded);
  const z0 = plain(b.D.state().design);
  const keep = (dn, what, tol) => {
    assert.notDeepEqual(dn.pts[0], z0.pts[0], `${what}: the start moved (the case under test)`);
    samePlace(builtAt(b, dn.pts, dn.bankZones[0].frac), builtAt(b, z0.pts, z0.bankZones[0].frac), tol, `${what}: bank`);
    samePlace(builtAt(b, dn.pts, dn.bridges[0].s), builtAt(b, z0.pts, z0.bridges[0].s), tol, `${what}: bridge`);
    samePlace(builtAt(b, dn.pts, dn.elevations[0].s), builtAt(b, z0.pts, z0.elevations[0].s), tol, `${what}: elevation`);
    if (z0.props && z0.props.length) samePlace(builtAt(b, dn.pts, dn.props[0].s), builtAt(b, z0.pts, z0.props[0].s), tol, `${what}: prop`);
  };
  // Shift-click span from N-3 round to 2: the splice keeps the road from its rejoin up to N-3, makes
  // that rejoin point the new index 0 and (past 200 points) RDP-thins the survivors at 1 m — hence 1.5 m.
  b.D.setTool("corner");
  assert.equal(b.D.applyStamp(N - 3, 2), true);
  keep(plain(b.D.state().design), "wrapped stamp", 1.5);
  // DELETE on the start point: old pts[1] becomes the start.
  b.D.load(loaded);
  assert.equal(b.D.deletePoint(0), true);
  keep(plain(b.D.state().design), "delete point 0", 0.5);
});

test("a full-lap width zone overlaps every span: SPAN WIDTH reads it, and a span edit keeps it on the rest of the lap (W10 #2)", () => {
  const b = bootHooked();
  b.D.init(b.G, { custom: b.C, root: b.root });
  const item = b.C.sanitize(design({ baseHW: 8, hwZones: [{ s0: 0, s1: 1, hw: 5, ease: 0.025 }] }));
  b.D.open({ design: item, shared: true });
  const row = rowOf(b.root, "SPAN WIDTH m"), val = row.children[2];
  b.hooks.onPick(5, {}); b.hooks.onPick(9, { shiftKey: true });
  assert.deepEqual([b.D.state().sel, b.D.state().span], [5, 9]);
  assert.equal(val.textContent, "5.0", "the road under the span is the full-lap zone's, not the 8.0 base");
  const c = cumOf(b.D.state().design.pts), L = c[b.D.state().design.pts.length], f0 = c[5] / L, f1 = c[9] / L;
  assert.equal(b.D.setSpanWidth(8), true, "the base width clears the span only");
  assert.deepEqual(plain(b.D.state().design.hwZones), [{ s0: f1, s1: f0, hw: 5, ease: 0.025 }], "the rest of the lap keeps 5.0");
  b.D.undo();
  assert.deepEqual(plain(b.D.state().design.hwZones), [{ s0: 0, s1: 1, hw: 5, ease: 0.025 }]);
  b.hooks.onPick(5, {}); b.hooks.onPick(9, { shiftKey: true });
  assert.equal(b.D.setSpanWidth(6), true, "a wider span than the full-lap zone");
  const z = plain(b.D.state().design.hwZones);
  assert.equal(z.length, 2);
  assert.deepEqual(z[0], { s0: f1, s1: f0, hw: 5, ease: 0.025 });
  assert.deepEqual([z[1].s0, z[1].s1, z[1].hw], [f0, f1, 6]);
  b.D.close();
});

test("REVERSE keeps the picked point and span on the same road (#9517 m1)", () => {
  const b = bootHooked();
  b.D.init(b.G, { custom: b.C, root: b.root });
  b.D.open({ design: b.C.sanitize(design({ baseHW: 8 })), shared: true });
  const pts0 = plain(b.D.state().design.pts), n = pts0.length;
  b.hooks.onPick(5, {});
  assert.equal(b.D.reverse(), true);
  assert.equal(b.D.state().sel, n - 5, "point 5 is now at n − 5");
  assert.deepEqual(plain(b.D.state().design.pts)[n - 5], pts0[5], "…and it is the same coordinates");
  b.D.undo(); b.hooks.onPick(5, {}); b.hooks.onPick(9, { shiftKey: true });
  assert.deepEqual([b.D.state().sel, b.D.state().span], [5, 9]);
  assert.equal(b.D.reverse(), true);
  assert.deepEqual([b.D.state().sel, b.D.state().span], [n - 9, n - 5], "the span still runs forward over the same points");
  b.D.close();
});

test("a span inside a longer width zone trims that zone to the road either side of the span", () => {
  const b = bootHooked();
  b.D.init(b.G, { custom: b.C, root: b.root });
  const pts = b.C.sanitize(design({ baseHW: 8 })).pts;
  const c = cumOf(pts), L = c[pts.length], f = (i) => c[i] / L;
  const item = b.C.sanitize(design({ baseHW: 8, hwZones: [{ s0: f(2), s1: f(12), hw: 5, ease: 0.025 }] }));
  b.D.open({ design: item, shared: true });
  const z0 = plain(b.D.state().design.hwZones)[0];
  b.hooks.onPick(5, {}); b.hooks.onPick(9, { shiftKey: true });
  assert.equal(b.D.setSpanWidth(8), true);
  assert.deepEqual(plain(b.D.state().design.hwZones), [Object.assign({}, z0, { s1: f(5) }), Object.assign({}, z0, { s0: f(9) })],
    "points 2-5 and 9-12 stay at 5.0; only the span goes back to base");
  b.D.close();
});

test("the map canvas leaves Tab to the browser; [ ] still walk the points (W10 #5)", () => {
  const b = bootScreen();
  openGreen(b);
  const canvas = b.root.querySelector("canvas");
  const key = (k, shiftKey = false) => { const e = { type: "keydown", key: k, shiftKey }; b.dom.dispatch(canvas, e); return e; };
  assert.notEqual(key("Tab").defaultPrevented, true);
  assert.equal(b.D.state().sel, -1, "Tab selects nothing");
  key("]");
  assert.equal(b.D.state().sel, 0);
  assert.notEqual(key("Tab").defaultPrevented, true, "a selected point does not trap Tab either");
  assert.notEqual(key("Tab", true).defaultPrevented, true);
  assert.equal(b.D.state().sel, 0, "…and does not cycle");
  b.D.close();
});

test("full-lap width survives REVERSE and START HERE through storage and engine rebuild", () => {
  const b = bootScreen();
  b.D.init(b.G, { custom: b.C, root: b.root });
  const item = b.C.sanitize(design({ baseHW: 8, hwZones: [{ s0: 0, s1: 1, hw: 5, ease: 0.025 }] }));
  for (const change of [() => b.D.reverse(), () => b.D.setStart(5), () => b.D.deletePoint(5)]) {
    b.D.open({ design: item, shared: true });
    assert.equal(change(), true);
    const stored = b.C.sanitize(b.D.state().design);
    assert.deepEqual(plain(stored.hwZones), plain(item.hwZones));
    const tr = b.V.build(stored).tr;
    assert.ok([...tr.hw].every((hw) => Math.abs(hw - 5) < 1e-6), "the entire road retains its authored width");
  }
  b.D.close();
});

test("untouched shared and imported documents remain recoverable when replaced", async () => {
  for (const source of ["share", "import"]) {
    const b = bootScreen();
    const green = openGreen(b);
    const first = b.C.sanitize({ ...green, name: "FIRST DOCUMENT", theme: "alpine" });
    const second = b.C.sanitize({ ...green, name: "SECOND DOCUMENT", theme: "oasis" });
    if (source === "share") b.D.open({ design: first, shared: true });
    else assert.equal(await b.D.loadFrom(await b.CD.encode(first)), true);
    b.C.setDraftPrev(null);
    b.D.close();
    b.D.open({ design: second, shared: true });
    assert.equal(b.C.list().length, 0);
    assert.equal(b.C.draftPrev().name, first.name, `${source}: previous draft survives replacement`);
    assert.equal(b.D.undo(), true);
    assert.equal(b.D.state().design.name, first.name);
    assert.equal(b.D.state().design.theme, first.theme);
    b.D.close();
  }
});

test("loading unchanged library content is exempt from stashing but an edited restored draft is protected", () => {
  const b = bootScreen(); openGreen(b);
  assert.equal(b.D.save().ok, true);
  const saved = b.C.list()[0];
  b.D.load(saved, "library", saved.id);
  b.C.setDraftPrev(null);
  b.D.open({ design: b.C.sanitize(design({ theme: "oasis" })), shared: true });
  assert.equal(b.C.draftPrev(), null);
  assert.equal(b.D.state().undo, 0);
  b.D.load({ ...saved, baseHW: saved.baseHW === 6 ? 7 : 6 }, "draft", saved.id);
  b.C.setDraftPrev(null);
  b.D.open({ design: saved, shared: true });
  assert.ok(b.C.draftPrev(), "a library origin does not make edited draft content saved");
  assert.notEqual(b.C.draftPrev().baseHW, saved.baseHW);
  b.D.close();
});

test("open({design}), EDIT and IMPORT never drop unsaved work: UNDO brings it back and the previous draft is kept on disk", async () => {
  const b = bootScreen();
  const green = openGreen(b);
  b.D.setTheme("alpine");                                   // unsaved work (still green)
  const mine = plain(b.D.state().design);
  const other = b.C.sanitize(Object.assign({}, green, { pts: green.pts.map(([x, z]) => [x + 40, z]) }));
  b.D.open({ design: other, shared: true });
  assert.deepEqual(plain(b.D.state().design.pts), plain(other.pts), "the shared design is on screen");
  assert.match(msgText(b), /UNDO brings back/, "…and the player is told how to get theirs back");
  assert.deepEqual(plain(b.C.draftPrev().pts), mine.pts, "the unsaved design is kept under apex26.customTrackDraftPrev");
  assert.equal(b.C.draftPrev().theme, "alpine");
  b.D.close();
  assert.deepEqual(plain(b.C.draft().pts), plain(other.pts), "the autosave writes the new draft…");
  assert.deepEqual(plain(b.C.draftPrev().pts), mine.pts, "…and cannot clobber the kept one");
  assert.equal(b.D.undo(), true);
  assert.deepEqual(plain(b.D.state().design.pts), mine.pts, "UNDO restores it");
  assert.equal(b.D.state().design.theme, "alpine");
  // A saved, unchanged design is not 'unsaved work': nothing is stashed.
  b.D.preview(); assert.equal(b.D.save().ok, true);
  b.C.setDraftPrev(null);
  b.D.open({ design: other });
  assert.equal(b.C.draftPrev(), null); assert.equal(b.D.state().undo, 0);
  // EDIT from MY CIRCUITS over an edit.
  b.D.setWidth(6);
  const saved = b.C.list()[0];
  b.D.load(saved, "library", saved.id);
  b.D.undo();
  assert.equal(b.D.state().design.baseHW, 6, "UNDO after EDIT is the edited design");
  // IMPORT (a pasted code) over an edit.
  b.D.setStart(4);
  const turned = plain(b.D.state().design.pts);
  assert.equal(await b.D.loadFrom(await b.CD.encode(b.C.sanitize(Object.assign({}, other, { theme: "oasis" })))), true);
  assert.equal(b.D.state().design.theme, "oasis");
  b.D.undo();
  assert.deepEqual(plain(b.D.state().design.pts), turned, "UNDO after IMPORT is the edited design");
  const mineP = mine.pts;
  // A FRESH PAGE: the unsaved work exists only as the autosaved draft. A share
  // link opened there must not let the 600 ms autosave overwrite it.
  const b2 = bootScreen({ customTrackDraft: Object.assign({}, mine, { theme: "harbour" }) });
  b2.D.init(b2.G, { custom: b2.C, root: b2.root });
  b2.D.open({ design: other, shared: true });
  b2.D.close();
  assert.deepEqual(plain(b2.C.draft().pts), plain(other.pts));
  assert.deepEqual(plain(b2.C.draftPrev().pts), mineP, "the on-disk draft survived the share link");
  assert.equal(b2.C.draftPrev().theme, "harbour");
  assert.equal(b2.D.undo(), true);
  assert.deepEqual(plain(b2.D.state().design.pts), mineP);
  assert.equal(b2.D.state().design.theme, "harbour");
});

test("SAVE durably updates the draft library link even after autosave has finished", () => {
  const b = bootScreen();
  // Drive the 600 ms draft debounce by hand (a real wait only slowed the file down).
  const timers = new Map(); let timerId = 0;
  b.ctx.setTimeout = (fn, ms) => { timers.set(++timerId, { fn, ms }); return timerId; };
  b.ctx.clearTimeout = (id) => timers.delete(id);
  // Match real GameStore's durable JSON boundary, rather than retaining aliases.
  b.ctx.GameStore.store.set = (k, v) => { b.data[k] = plain(v); };
  openGreen(b);
  const a = b.D.save(); assert.equal(a.ok, true);
  b.D.setTheme("alpine");
  const draft = [...timers.values()].find((t) => t.ms === 600);
  assert.ok(draft, "the edit scheduled the draft autosave");
  draft.fn();
  assert.equal(b.data.customTrackDraft.originId, a.id, "autosaved before SAVE");
  const saved = b.D.save(); assert.equal(saved.ok, true);
  assert.notEqual(saved.id, a.id);
  const disk = plain(b.data); // reload without close(), which independently flushes
  b.D.close();
  const next = bootScreen(disk);
  next.D.init(next.G, { custom: next.C, root: next.root }); next.D.open();
  assert.equal(next.D.state().design.originId, saved.id);
  next.D.setTheme("oasis");
  assert.equal(next.D.save().ok, true);
  assert.equal(next.C.list().length, 1, "save after reload replaces, never duplicates");
  next.D.close();
});

test("MY CIRCUITS recovers the previous unsaved draft after a fresh-page reload", () => {
  const b = bootScreen(); openGreen(b);
  b.D.setTheme("alpine");
  const mine = plain(b.D.state().design);
  b.D.load(b.C.sanitize(design({ theme: "oasis" })), "replacement");
  b.D.close();
  const next = bootScreen(plain(b.data));
  next.D.init(next.G, { custom: next.C, root: next.root }); next.D.open();
  assert.equal(next.D.state().design.theme, "oasis");
  next.D.showPane("library");
  const recover = chipsIn(next.root, "RECOVER PREVIOUS DRAFT")[0];
  assert.equal(recover.hidden, false, "recovery is reachable even with an empty library");
  recover.click();
  assert.deepEqual(plain(next.D.state().design.pts), mine.pts);
  assert.equal(next.D.state().design.theme, "alpine");
  assert.equal(next.C.draft().theme, "alpine", "recovery immediately persists");
  assert.equal(next.D.undo(), true, "the current unsaved replacement is itself protected");
  assert.equal(next.D.state().design.theme, "oasis");
  next.D.close();
});

test("both designer canvases take the keyboard, so a screen reader hands them the keys", () => {
  const b = bootScreen(); openGreen(b);
  const roles = walk(b.root).filter((e) => e.tagName === "CANVAS" && e.tabIndex === 0).map((e) => e.getAttribute("role"));
  assert.deepEqual(roles, ["application", "application"]);
});

test("MY CIRCUITS deletion reports whether the removal was saved", () => {
  for (const durable of [false, true]) {
    const b = bootScreen(); openGreen(b);
    const saved = b.D.save(); assert.equal(saved.ok, true);
    b.D.showPane("library");
    b.ctx.GameStore.store.write = (key, value) => {
      b.data[key] = value;
      return { ok: true, durable, reason: durable ? null : "quota" };
    };
    const library = panes(b)[1];
    const name = walk(library).find((e) => e.tagName === "STRONG").textContent;
    const said = (text) => chipsIn(library, text)[0].getAttribute("aria-label");
    assert.deepEqual([said("EDIT"), said("RACE"), said("DELETE")], [`Edit ${name}`, `Race ${name}`, `Delete ${name}`]);
    chipsIn(library, "DELETE")[0].click();
    assert.equal(said("DELETE?"), `Confirm delete ${name}`);
    chipsIn(library, "DELETE?")[0].click();
    assert.equal(b.C.list().length, 0, "the circuit disappears in this session");
    assert.match(msgText(b), durable ? /^Deleted / : /could not be saved.*return after reload/i);
    assert.equal(b.root.querySelector(".td-msg").dataset.warn, durable ? "" : "1");
  }
});

test("the first DELETE tap arms only that circuit's button (#16216)", () => {
  const b = bootScreen();
  openGreen(b, 7); assert.equal(b.D.save().ok, true);
  b.D.randomise(11); b.D.preview(); assert.equal(b.D.save().ok, true);
  b.D.showPane("library");
  const library = panes(b)[1];
  const armed = () => walk(library).filter((e) => e.classList && e.classList.contains("armed")).map((e) => e.getAttribute("aria-label"));
  assert.equal(chipsIn(library, "DELETE").length, 2, "two saved circuits");
  assert.deepEqual(armed(), [], "nothing is armed before a tap");
  const second = chipsIn(library, "DELETE")[1], name = second.getAttribute("aria-label").replace("Delete ", "");
  second.click();
  assert.deepEqual(armed(), [`Confirm delete ${name}`], "only the tapped circuit's button");
  assert.ok(chipsIn(library, "DELETE?")[0].classList.contains("sel-chip"), "still a chip");
  assert.equal(b.C.list().length, 2, "the first tap deletes nothing");
});

test("looking at two saved circuits keeps the unsaved one in the previous-draft slot (#16388 P2)", () => {
  const b = bootPersistedScreen(); openGreen(b);
  const [A, B] = [7, 11].map((seed) => { b.D.randomise(seed); b.D.preview(); const r = b.D.save(); assert.equal(r.ok, true); return b.C.get(r.id); });
  b.D.randomise(5); b.D.setTheme("alpine");   // W: drawn, never saved
  const W = plain(b.D.state().design.pts);
  b.D.load(A, "library", A.id); b.D.preview();
  assert.deepEqual(plain(b.C.draftPrev().pts), W);
  b.D.load(B, "library", B.id); b.D.preview();
  assert.deepEqual(plain(b.C.draftPrev().pts), W, "A was only looked at: it never takes the drawing's place");
  b.D.setWidth(6);
  b.D.load(A, "library", A.id);
  assert.deepEqual([b.C.draftPrev().originId, b.C.draftPrev().baseHW], [B.id, 6], "an EDITED saved circuit is unsaved work, and is kept");
  b.D.close();
});

test("a drawing storage refused to copy stays in UNDO while saved circuits are looked at (#16388 P2)", () => {
  const b = bootPersistedScreen(); openGreen(b);
  const [A, B] = [7, 11].map((seed) => { b.D.randomise(seed); b.D.preview(); const r = b.D.save(); assert.equal(r.ok, true); return b.C.get(r.id); });
  b.D.randomise(5); b.D.setTheme("alpine");
  const W = plain(b.D.state().design.pts);
  b.blockWrites(true);
  b.D.load(A, "library", A.id); b.D.preview();
  b.D.load(B, "library", B.id); b.D.preview();
  assert.equal(b.D.undo(), true, "UNDO is the only copy, so it is not cleared");
  assert.deepEqual(plain(b.D.state().design.pts), W);
  b.D.close();
});

test("opening the same shared link twice keeps the unsaved circuit in the previous-draft slot (#16388 P1)", () => {
  const disk = new Map();
  const visit = (shared) => {
    const b = bootPersistedScreen(disk);
    b.D.init(b.G, { custom: b.C, root: b.root });
    b.D.open(shared ? { design: shared, shared: true } : undefined);
    return b;
  };
  const a = visit(); a.D.randomise(7); a.D.setTheme("alpine"); a.flushDraft();
  const D = plain(a.D.state().design.pts), S = a.C.sanitize(design({ name: "FRIEND", theme: "oasis" }));
  for (let i = 0; i < 3; i++) {
    const b = visit(S); b.D.preview(); b.flushDraft();
    assert.equal(b.C.draft().name, "FRIEND");
    assert.deepEqual(plain(b.C.draftPrev().pts), D, "visit " + (i + 1) + ": the drawing is still there to recover");
  }
  // One edit to the friend's circuit, a rename included, makes it the player's work.
  const c = visit(); c.D.setName("MINE NOW"); c.flushDraft();
  const d = visit(S);
  assert.equal(d.C.draftPrev().name, "MINE NOW");
  // The mark is this device's note: an exported or saved design never carries it.
  assert.equal("asLoaded" in d.C.sanitize(d.D.state().design), false);
});

test("RANDOMISE, TRACK OF THE DAY, START FROM and USE keep the unsaved circuit after the page closes (#16388 P4)", async () => {
  const ways = {
    randomise: (D) => D.randomise(11),
    totd: (D) => D.trackOfTheDay(),
    from: (D) => D.startFrom("monza"),
    use: async (D) => { assert.equal(await D.designed("FAST", 4242), true); return D.useCandidate(0); },
  };
  for (const [how, replace] of Object.entries(ways)) {
    const b = bootPersistedScreen();
    if (how === "use") b.ctx.setTimeout = setTimeout;
    openGreen(b); b.D.setTheme("alpine");
    const W = plain(b.D.state().design.pts), undos = b.D.state().undo;
    assert.equal(await replace(b.D), true, how);
    assert.equal(b.D.state().undo, undos + 1, how + ": one UNDO entry");
    for (let i = 0; i < 3; i++) assert.equal(b.D.randomise(20 + i), true);
    b.D.close();
    const next = bootPersistedScreen(b.disk);
    next.D.init(next.G, { custom: next.C, root: next.root }); next.D.open();
    assert.deepEqual(plain(next.C.draftPrev().pts), W, how + ": repeated presses never push the drawing out");
    next.D.showPane("library"); chipsIn(next.root, "RECOVER PREVIOUS DRAFT")[0].click();
    assert.deepEqual([plain(next.D.state().design.pts), next.D.state().design.theme], [W, "alpine"], how);
    next.D.close();
  }
  // A generated loop the player then changed is work, and is kept like a drawing.
  const b = bootPersistedScreen(); openGreen(b); b.D.setWidth(6);
  b.D.randomise(11);
  assert.equal(b.C.draftPrev().baseHW, 6);
  b.D.close();
});

test("recovering after reload keeps a name-only edit to a saved circuit in undo", () => {
  const b = bootScreen(); openGreen(b);
  b.D.setName("Previous A"); b.D.setTheme("alpine");
  b.D.load(b.C.sanitize(design({ theme: "oasis" })), "replacement"); b.D.preview();
  assert.equal(b.D.save().ok, true);
  b.D.setName("Unsaved B name"); b.D.close();
  const next = bootScreen(plain(b.data));
  next.D.init(next.G, { custom: next.C, root: next.root }); next.D.open();
  next.D.showPane("library"); chipsIn(next.root, "RECOVER PREVIOUS DRAFT")[0].click();
  assert.equal(next.D.state().design.name, "PREVIOUS A");
  assert.equal(next.C.draftPrev().name, "UNSAVED B NAME", "also protected across another reload");
  assert.equal(next.D.undo(), true);
  assert.equal(next.D.state().design.name, "UNSAVED B NAME");
  next.D.close();
});

test("UNDO inside one design keeps its name and library link (setName and SAVE sit outside the history)", () => {
  const b = bootScreen();
  b.D.init(b.G, { custom: b.C, root: b.root });
  b.D.open(); b.D.randomise(7); b.D.preview();
  b.D.setTheme("alpine");                       // an undoable edit, taken before the rename
  b.D.setName("Renamed Loop");
  assert.equal(b.D.undo(), true);
  assert.equal(b.D.state().design.theme !== "alpine", true, "the edit was undone");
  assert.equal(b.D.state().design.name, b.C.sanitizeName("Renamed Loop"), "…but not the rename");
  b.D.preview(); assert.equal(b.D.save().ok, true);
  const n = b.C.list().length, id = b.D.state().design.originId;
  b.D.redo(); b.D.undo();                       // walk back across the SAVE
  assert.equal(b.D.state().design.originId, id, "the library link survives UNDO");
  b.D.preview(); assert.equal(b.D.save().ok, true);
  assert.equal(b.C.list().length, n, "SAVE replaces the circuit instead of adding a copy");
});

test("closing Designer refreshes its picker once before focusing the replacement control", async () => {
  const b = bootScreen();
  const replacement = b.dom.byId("replacement-picker-tile");
  replacement.tagName = "BUTTON";
  let calls = 0;
  b.D.open({ onClose(starting) {
    assert.equal(starting, false);
    assert.equal(b.root.hidden, true);
    calls++;
    return replacement;
  } });
  b.D.close();
  await Promise.resolve();
  assert.equal(calls, 1);
  assert.equal(b.dom.document.activeElement, replacement);
  b.D.open();
  b.D.close();
  assert.equal(calls, 1, "later visits do not retain the picker callback");
});

test("a share link while the screen is open keeps the return focus; EDIT → SAVE replaces the circuit; a full library names its limit", async () => {
  const b = bootScreen();
  const door = b.dom.byId("mb-designer"); door.tagName = "BUTTON";
  door.focus();
  openGreen(b);
  b.root.querySelector("canvas").focus();          // the player is working in the screen
  b.D.open({ design: b.C.sanitize(b.D.state().design), shared: true });   // hashchange while open
  b.D.close();
  assert.equal(b.dom.document.activeElement, door, "close returns focus to the title door, not into the hidden dialog");
  // EDIT a saved circuit, change its geometry, SAVE: one entry, the new id.
  b.D.open(); b.D.preview();
  const first = b.D.save();
  assert.equal(first.ok, true);
  const item = b.C.get(first.id);
  // The picker's EDIT chip calls open({ design, originId }) exactly like the library does (the spec proves the chip).
  b.D.open({ design: item, originId: item.id });
  b.D.setStart(3); b.D.preview();
  const second = b.D.save();
  assert.equal(second.ok, true); assert.notEqual(second.id, first.id);
  assert.deepEqual(plain(b.D.state().library), [second.id], "replaced, not duplicated");
  b.D.setWidth(6); b.D.preview();
  const third = b.D.save();
  assert.deepEqual(plain(b.D.state().library), [third.id], "…on every later SAVE too");
  b.D.open({ design: b.C.get(third.id), originId: third.id, shared: true });
  assert.equal(b.D.state().design.originId, undefined, "a shared import never replaces a local design");
  // A full library: RACE on a NEW design is refused with the limit named.
  for (let i = 0; b.C.list().length < b.C.LIMITS.items; i++) assert.equal(b.C.upsert(Object.assign({}, b.C.get(third.id), { seed: 1000 + i })).ok, true);
  b.D.randomise(23); b.D.preview();
  assert.equal(b.D.race("gp"), false);
  assert.match(msgText(b), /full \(24 circuits\).*to race/, msgText(b));
  assert.deepEqual(b.clicks, [], "no race door pressed");
});

test("CHECKS is not a live region; count changes are announced once; an unbuildable loop never reads 'All checks pass'", () => {
  const b = bootScreen();
  const d0 = openGreen(b);
  const list = b.root.querySelector('[aria-label="Design checks"]');
  assert.equal(list.getAttribute("aria-live"), null, "the 80 ms rebuild is not read out");
  const tiny = Object.assign({}, d0, { pts: Array.from({ length: 36 }, (_, i) => [Math.round(120 * Math.cos(i / 36 * 2 * Math.PI) * 4) / 4, Math.round(80 * Math.sin(i / 36 * 2 * Math.PI) * 4) / 4]) });
  b.D.load(tiny);
  const v = b.D.preview();
  assert.equal(v.ok, false); assert.ok(v.red >= 1, "a ~630 m loop is RED, never a silent fail");
  assert.notEqual(list.children[0].dataset.level, "ok");
  assert.match(msgText(b), /CHECKS: \d+ red issue/, msgText(b));
  const said = msgText(b);
  b.D.preview();
  assert.equal(msgText(b), said, "the same counts are not announced again");
});

test("IMPORT caps the file size; a malformed link or code is a message, never a throw", async () => {
  const b = bootScreen();
  openGreen(b);
  assert.equal(await b.D.importFile({ size: 2 << 20, text: async () => { throw new Error("must not read"); } }), false);   // past the library cap (#11791 A3)
  assert.match(msgText(b), /too big/);
  assert.equal(await b.D.loadFrom("https://x.example/#track=%E0%A4%A"), false);
  assert.ok(msgText(b).length > 0, "a message, not silence");
  assert.equal(await b.D.loadFrom("APXT1.z.%%%"), false);
  assert.ok(msgText(b).length > 0);
});

test("a pasted SHARE CODE over IMPORT_MAX is refused before JSON.parse; a valid code still loads (#11547)", async () => {
  const b = bootScreen();
  openGreen(b);
  const code = await b.D.shareCode(), pts = plain(b.D.state().design.pts);
  const field = b.root.querySelector('[aria-label="Share code or link"]');
  const IMPORT_MAX = 64 * 1024;   // designer.js's cap, the same one importFile reads
  const realParse = b.ctx.JSON.parse;
  let parses = 0;
  b.ctx.JSON.parse = (...a) => { parses++; return realParse(...a); };
  try {
    field.value = "{" + "x".repeat(IMPORT_MAX);   // IMPORT_MAX + 1 characters, JSON-shaped
    assert.equal(field.value.length, IMPORT_MAX + 1);
    assert.equal(await b.D.loadFrom(field.value), false);
    const TOO_BIG = "That is too big to be an Apex 26 circuit (64 KB max)";
    assert.equal(msgText(b), TOO_BIG);
    assert.equal(parses, 0, "JSON.parse is never reached for an oversized paste");
    // The Enter route takes the same door: clear the message first so the refusal is its own.
    assert.equal(await b.D.loadFrom(""), false);
    assert.notEqual(msgText(b), TOO_BIG);
    field.dispatchEvent({ type: "keydown", key: "Enter", preventDefault() {} });
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(msgText(b), TOO_BIG);
    assert.equal(parses, 0);
  } finally { b.ctx.JSON.parse = realParse; }
  b.D.randomise(99); b.D.preview();
  assert.equal(await b.D.loadFrom(code), true, "a valid share code still loads");
  assert.deepEqual(plain(b.D.state().design.pts), pts);
});

test("arrow nudges coalesce into one UNDO; arrows pass to MenuNav with nothing selected; Escape / B lets go of the canvas", async () => {
  const b = bootScreen();
  const win = [];
  b.ctx.addEventListener = (type, fn, cap) => win.push({ type, fn, cap });   // window === the VM global here
  // The file menu's Escape is a TopModal claim, asked from modal.js's one window-capture listener.
  b.ctx.TopModal = { claimEscape: (fn) => win.push({ type: "keydown", fn, cap: true, claim: true }) };
  openGreen(b);
  const canvas = b.root.querySelector("canvas");
  const key = (k) => { const e = { type: "keydown", key: k }; b.dom.dispatch(canvas, e); return e; };
  canvas.focus();
  assert.equal(canvas.dataset.arrows, "pass", "nothing selected: MenuNav may walk focus off the canvas");
  assert.notEqual(key("ArrowLeft").defaultPrevented, true, "…so the canvas leaves the key alone");
  key("]");
  assert.equal(b.D.state().sel, 0);
  assert.equal(canvas.dataset.arrows, "own");
  const u0 = b.D.state().undo, p0 = plain(b.D.state().design.pts[0]);
  for (let i = 0; i < 4; i++) assert.equal(key("ArrowRight").defaultPrevented, true);
  assert.deepEqual(plain(b.D.state().design.pts[0]), [p0[0] - 4, p0[1]]);
  assert.equal(b.D.state().undo, u0 + 1, "four presses, one UNDO entry");
  key("]"); key("ArrowUp");
  assert.equal(b.D.state().undo, u0 + 2, "a new point starts a new entry");
  b.D.undo();
  assert.deepEqual(plain(b.D.state().design.pts[0]), [p0[0] - 4, p0[1]]);
  b.D.undo();
  assert.deepEqual(plain(b.D.state().design.pts[0]), p0, "one UNDO takes back the whole run");
  // MenuNav: a <canvas> owns the arrows unless it says data-arrows="pass".
  const sb = { Math, Object, Array, Number, String, JSON, Map, Set, WeakMap, RegExp, Promise, Date, document: b.dom.document, UiLayers: { LAYER_IDS: [], shown: () => true, top: () => null }, Log: { info() {}, warn() {}, debug() {} }, addEventListener() {}, removeEventListener() {}, setTimeout: () => 0, clearTimeout() {}, getComputedStyle: () => ({ getPropertyValue: () => "" }), innerWidth: 800, innerHeight: 600, requestAnimationFrame: () => 0 };
  sb.window = sb;
  loadDom(sb);
  vm.runInNewContext(read("js/ui/menu-nav.js").replace(/^const\b/gm, "var"), sb, { filename: absSrc("js/ui/menu-nav.js") });
  key("]");
  assert.equal(sb.MenuNav.ownsArrows(canvas, "ArrowDown", { isTrusted: false }), true, "a selected point: the pad's arrows nudge it");
  // B on a pad arrives as `cancel` on the dialog; Escape as a keydown. Window capture runs first.
  const back = win.filter((l) => l.cap && (l.type === "cancel" || l.type === "keydown"));
  assert.equal(back.length, 3, "file-menu Escape plus canvas Escape/cancel are captured before modal dismissal");
  assert.equal(back.filter((l) => l.claim).length, 1, "the file menu claims Escape through TopModal.claimEscape");
  const cancel = { type: "cancel", defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; } };
  back.find((l) => l.type === "cancel").fn(cancel);
  assert.equal(cancel.defaultPrevented, true); assert.equal(cancel.stopped, true, "the screen's close door never sees it");
  assert.equal(b.D.state().sel, -1);
  assert.notEqual(b.dom.document.activeElement, canvas, "focus left the canvas");
  assert.equal(canvas.dataset.arrows, "pass");
  assert.equal(sb.MenuNav.ownsArrows(canvas, "ArrowDown", { isTrusted: false }), false);
  const again = { type: "cancel", defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} };
  back.find((l) => l.type === "cancel").fn(again);
  assert.equal(again.defaultPrevented, false, "a second B closes the screen as before");
});

/** A DesignerCanvas over a 1.6 km loop, with a recording 2D context. */
function bootCanvas() {
  const b = bootScreen();
  const canvas = b.dom.document.createElement("canvas");
  const fills = [];
  canvas.getContext = () => new Proxy({}, { get: (t, k) => (k === "fill" ? () => fills.push(t.fillStyle) : k in t ? t[k] : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
  const ev = { changes: [], picks: [], deletes: [], limits: [] };
  let cv = null;
  cv = b.DC.create(canvas, {
    onChange: (pts, kind) => { ev.changes.push({ pts, kind }); cv.setPoints(pts); },
    onPick: (i) => ev.picks.push(i), onDelete: (i) => ev.deletes.push(i), onSelect: () => {}, onLimit: (w) => ev.limits.push(w),
  });
  const pts = [];
  for (let i = 0; i < 24; i++) { const t = i / 24 * Math.PI * 2; pts.push([Math.round(300 * Math.cos(t) * 4) / 4, Math.round(200 * Math.sin(t) * 4) / 4]); }
  cv.setPoints(pts);
  const scr = (p) => { const v = cv.view(); return { clientX: (v.cx - p[0]) * v.scale + v.w / 2, clientY: (v.cz - p[1]) * v.scale + v.h / 2 }; };
  const fire = (type, at, id = 1, extra) => b.dom.dispatch(canvas, Object.assign({ type, pointerId: id }, at, extra));
  const tap = (at, id = 1) => { fire("pointerdown", at, id); fire("pointerup", at, id); };
  return { b, canvas, cv, ev, pts, scr, fire, tap, fills };
}

test("DesignerCanvas: lostpointercapture abandons a drag (no phantom pinch after a hidden dialog)", () => {
  const h = bootCanvas();
  h.fire("pointerdown", h.scr(h.pts[2]), 1);
  h.fire("lostpointercapture", {}, 1);              // the dialog hid mid-drag: no pointerup ever comes
  const a = h.scr(h.pts[5]);
  h.fire("pointerdown", a, 2);
  h.fire("pointermove", { clientX: a.clientX + 30, clientY: a.clientY }, 2);
  h.fire("pointerup", { clientX: a.clientX + 30, clientY: a.clientY }, 2);
  assert.equal(h.ev.changes.length, 1, "the next touch is a drag, not the second finger of a pinch");
  assert.equal(h.ev.changes[0].kind, "move");
  // reset() (the designer calls it on open / close) clears a stuck pointer too.
  h.fire("pointerdown", h.scr(h.pts[7]), 3);
  h.cv.reset();
  h.tap(h.scr(h.pts[9]), 4);
  assert.deepEqual(h.ev.picks, [9]);
});

test("DesignerCanvas: double-tap deletes only under SELECT and only the handle both taps picked", () => {
  const h = bootCanvas();
  const at = h.scr(h.pts[6]);
  h.cv.setTool("corner");
  h.tap(at); h.tap(at); h.fire("dblclick", at);
  assert.deepEqual(h.ev.deletes, [], "a stamp tool's double-tap is two stamps, never a delete");
  h.cv.setTool("select");
  h.tap(at); h.tap(at); h.fire("dblclick", at);
  assert.deepEqual(h.ev.deletes, [6], "two picks of one handle under SELECT");
  // Two quick taps on the ROAD: the first inserts a point, the second lands on it.
  const mid = h.scr([(h.pts[5][0] + h.pts[6][0]) / 2, (h.pts[5][1] + h.pts[6][1]) / 2]);
  h.tap(mid); h.tap(mid); h.fire("dblclick", mid);
  assert.equal(h.ev.changes.filter((c) => c.kind === "insert").length, 1);
  assert.deepEqual(h.ev.deletes, [6], "the inserted point is not deleted by the same double-tap");
});

test("DesignerCanvas: a tap on the road at the point cap inserts nothing and says so (bug-hunt H10)", () => {
  const h = bootCanvas();
  // 200 points in four tight clusters, so the long edges between them are far from every handle.
  const max = h.b.C.LIMITS.ptsMax, ring = [], corners = [[-1000, -700], [1000, -700], [1000, 700], [-1000, 700]];
  for (const c of corners) for (let i = 0; i < max / 4; i++) ring.push([c[0] + i * 0.25, c[1]]);
  h.cv.setPoints(ring); h.cv.fit();
  const edge = [(ring[49][0] + ring[50][0]) / 2, (ring[49][1] + ring[50][1]) / 2];
  h.tap(h.scr(edge));
  assert.equal(h.ev.changes.filter((c) => c.kind === "insert").length, 0, "the 201st point is refused (validate.js and the registry both red it)");
  assert.deepEqual(h.ev.limits, ["points"], "the screen is told, so it can say why");
  h.cv.setPoints(ring.slice(0, max - 1)); h.cv.fit();
  h.tap(h.scr(edge));
  assert.equal(h.ev.changes.filter((c) => c.kind === "insert").length, 1, "one under the cap still inserts");
});

test("DesignerCanvas: a drag stops at the storage bounds; a preview landing mid-drag keeps the road stale", () => {
  const h = bootCanvas();
  const tr = { n: h.pts.length, px: h.pts.map((p) => p[0]), pz: h.pts.map((p) => p[1]), hw: h.pts.map(() => 7), total: 1600 };
  h.cv.setBuilt(tr);
  const a = h.scr(h.pts[3]);
  // Select first, then press-drag (select-without-move: first press may still
  // arm a mouse drag past DRAG_MOUSE once the threshold is crossed).
  h.fire("pointerdown", a);
  h.fire("pointermove", { clientX: a.clientX + 40, clientY: a.clientY });
  h.fills.length = 0;
  h.cv.setBuilt(tr);                                 // the 80 ms preview of the PREVIOUS edit
  assert.ok(h.fills.includes(h.b.DC.COL.roadStale) && !h.fills.includes(h.b.DC.COL.road), "still drawn stale: " + h.fills.join(","));
  h.fire("pointerup", { clientX: a.clientX + 40, clientY: a.clientY });
  h.cv.zoom(1e-6);                                   // MIN_SCALE: the canvas spans tens of km
  const b0 = h.scr(h.ev.changes[0].pts[3]);
  h.fire("pointerdown", b0);
  h.fire("pointermove", { clientX: 1e6, clientY: -1e6 });
  h.fire("pointerup", { clientX: 1e6, clientY: -1e6 });
  const p = h.ev.changes[h.ev.changes.length - 1].pts[3];
  assert.deepEqual(plain(p), [-h.b.C.LIMITS.coord, h.b.C.LIMITS.coord], "clamped to ±10 km, so the design stays saveable");
});

test("DesignerCanvas: select-without-move — tap keeps coords; jitter below threshold keeps coords; drag on selected moves", () => {
  const h = bootCanvas();
  assert.equal(h.b.DC.DRAG_MOUSE, 6);
  assert.equal(h.b.DC.DRAG_TOUCH, 10);
  assert.equal(h.b.DC.HIT_TOUCH, 44);
  const i = 4;
  const before = plain(h.pts[i]);
  const at = h.scr(h.pts[i]);
  // Tap: select only — no onChange.
  h.tap(at);
  assert.deepEqual(h.ev.picks, [i], "tap picks the node");
  assert.equal(h.ev.changes.length, 0, "tap does not move");
  assert.equal(h.cv.selection().sel, i, "canvas selection follows the tap");
  assert.deepEqual(plain(h.pts[i]), before, "coordinates unchanged after tap");
  // Below-threshold jitter while selected (mouse DRAG_MOUSE = 6).
  h.fire("pointerdown", at, 2, { pointerType: "mouse" });
  h.fire("pointermove", { clientX: at.clientX + 4, clientY: at.clientY + 3 }, 2, { pointerType: "mouse" });
  h.fire("pointerup", { clientX: at.clientX + 4, clientY: at.clientY + 3 }, 2, { pointerType: "mouse" });
  assert.equal(h.ev.changes.length, 0, "below-threshold jitter does not move");
  // Already selected + drag above threshold → move.
  h.fire("pointerdown", at, 3, { pointerType: "mouse" });
  h.fire("pointermove", { clientX: at.clientX + 40, clientY: at.clientY }, 3, { pointerType: "mouse" });
  h.fire("pointerup", { clientX: at.clientX + 40, clientY: at.clientY }, 3, { pointerType: "mouse" });
  assert.equal(h.ev.changes.length, 1, "deliberate drag moves");
  assert.equal(h.ev.changes[0].kind, "move");
  assert.notDeepEqual(plain(h.ev.changes[0].pts[i]), before, "coordinates changed");
});

test("DesignerCanvas: empty-space drag pans without moving nodes; touch tap does not move", () => {
  const h = bootCanvas();
  const i = 8;
  const before = plain(h.pts.map((p) => p.slice()));
  const v0 = h.cv.view();
  // Empty space far from every handle.
  const empty = { clientX: 8, clientY: 8 };
  h.fire("pointerdown", empty, 1, { pointerType: "mouse" });
  h.fire("pointermove", { clientX: 48, clientY: 28 }, 1, { pointerType: "mouse" });
  h.fire("pointerup", { clientX: 48, clientY: 28 }, 1, { pointerType: "mouse" });
  assert.equal(h.ev.changes.length, 0, "pan never edits points");
  assert.deepEqual(plain(h.pts), before);
  const v1 = h.cv.view();
  assert.ok(Math.abs(v1.cx - v0.cx) > 0.01 || Math.abs(v1.cz - v0.cz) > 0.01, "view panned");
  // Touch tap on a handle: select only (needs hold or prior select to drag).
  const at = h.scr(h.pts[i]);
  h.fire("pointerdown", at, 2, { pointerType: "touch" });
  h.fire("pointermove", { clientX: at.clientX + 8, clientY: at.clientY + 6 }, 2, { pointerType: "touch" }); // < DRAG_TOUCH
  h.fire("pointerup", { clientX: at.clientX + 8, clientY: at.clientY + 6 }, 2, { pointerType: "touch" });
  assert.equal(h.ev.changes.length, 0, "touch jitter below threshold does not move");
  assert.deepEqual(h.ev.picks.at(-1), i);
});

// ── 2026-10-01 usability: FIX chips, HOW TO, the first-open card, hints, labels, the context row ──
/** Every descendant of `root` (the mini DOM has no descendant selectors). */
const walk = (n, out = []) => { for (const c of n.children || []) { out.push(c); walk(c, out); } return out; };
const chipsIn = (n, text) => walk(n).filter((e) => e.tagName === "BUTTON" && (text == null || e.textContent === text));
/** The rail's three panes in build order: design, library, howto. */
const panes = (b) => b.root.querySelector(".td-rail").children.filter((c) => c.tagName === "SECTION");
/** A ~1.6 km ellipse: RED on length and on the start straights. */
function shortLoop(b) {
  const d0 = openGreen(b);
  const pts = [];
  for (let i = 0; i < 36; i++) { const t = i / 36 * Math.PI * 2; pts.push([Math.round(300 * Math.cos(t) * 4) / 4, Math.round(200 * Math.sin(t) * 4) / 4]); }
  b.D.load(Object.assign({}, d0, { pts }));
  const v = b.D.preview();
  assert.equal(v.ok, false);
  return d0;
}

test("FIX chips: only on rows TrackFixes can repair; FIX commits one UNDO entry and says so; the press never reaches the row", () => {
  const b = bootScreen();
  const seen = [];
  let green = null;
  b.ctx.TrackFixes = {
    canFix: (it) => it.code === "length",
    apply: (d, it, built) => { seen.push({ code: it.code, built: !!(built && built.issues) }); return seen.length === 1 ? { design: Object.assign({}, d, { pts: green.pts }), msg: "lap stretched to 3.2 km" } : null; },
    fixAll: () => null,
  };
  green = shortLoop(b);
  const rows = b.root.querySelector('[aria-label="Design checks"]').children;
  const fixable = rows.filter((li) => chipsIn(li, "FIX").length);
  assert.equal(fixable.length, 1, "one FIX chip, on the length row");
  assert.match(fixable[0].textContent, /Lap is/);
  assert.ok(rows.filter((li) => li.dataset.level === "red").length > 1, "the start rows are red too, and carry no chip");
  const fixAll = chipsIn(b.root, "FIX ALL")[0];
  assert.equal(fixAll.hidden, false, "FIX ALL shows while a red issue is fixable");
  const u0 = b.D.state().undo;
  const ev = { type: "click", bubbles: true };
  b.dom.dispatch(chipsIn(fixable[0], "FIX")[0], ev);
  assert.equal(ev.propagationStopped, true, "the chip's click stops at the chip (the row would refocus the canvas)");
  assert.deepEqual(plain(seen), [{ code: "length", built: true }], "apply(design, issue, the current verdict)");
  assert.equal(b.D.state().undo, u0, "preview does not commit");
  chipsIn(b.root, "APPLY REPAIR")[0].click();
  assert.equal(b.D.state().undo, u0 + 1, "one UNDO entry");
  assert.deepEqual(plain(b.D.state().design.pts), plain(green.pts));
  assert.equal(msgText(b), "Fixed: lap stretched to 3.2 km — UNDO to revert");
  assert.equal(b.D.preview().ok, true);
  assert.equal(chipsIn(b.root, "FIX ALL")[0].hidden, true, "nothing red, no FIX ALL");
  assert.equal(b.D.undo(), true);
  assert.equal(b.D.preview().ok, false, "UNDO takes the fix back");
  b.dom.dispatch(chipsIn(b.root.querySelector('[aria-label="Design checks"]'), "FIX")[0], { type: "click", bubbles: true });
  assert.equal(msgText(b), "No automatic fix for this one");
  // No TrackFixes (the module did not load): no chips at all, never a throw.
  delete b.ctx.TrackFixes;
  b.D.preview();
  assert.equal(chipsIn(b.root.querySelector('[aria-label="Design checks"]'), "FIX").length, 0);
  assert.equal(chipsIn(b.root, "FIX ALL")[0].hidden, true);
});

test("FIX ALL runs fixAll(design, TrackValidate.check) and commits once, naming the codes it applied", () => {
  const b = bootScreen();
  let green = null;
  const calls = [];
  b.ctx.TrackFixes = {
    canFix: (it) => it.code === "length" || it.code === "start",
    apply: () => null,
    fixAll: (d, check) => { calls.push(check === b.V.check); return { design: Object.assign({}, d, { pts: green.pts }), applied: ["length", "start"] }; },
  };
  let fits = 0;
  const real = b.DC;
  b.ctx.DesignerCanvas = { create: (c, h) => { const api = real.create(c, h), fit = api.fit; api.fit = () => { fits++; return fit(); }; return api; } };
  green = shortLoop(b);
  assert.ok(chipsIn(b.root.querySelector('[aria-label="Design checks"]'), "FIX").length >= 2, "every fixable row has its chip");
  const u0 = b.D.state().undo, f0 = fits;
  chipsIn(b.root, "FIX ALL")[0].click();
  assert.deepEqual(calls, [true], "handed the validator's own check");
  assert.equal(b.D.state().undo, u0, "preview does not commit");
  chipsIn(b.root, "APPLY REPAIR")[0].click();
  assert.equal(b.D.state().undo, u0 + 1, "one UNDO entry for the whole batch");
  assert.equal(b.D.state().sel, 0, "a start remedy selects the new point 0, as START HERE does");
  assert.equal(fits, f0 + 1, "a length remedy rescales the loop, so the view refits");
  assert.equal(msgText(b), "Fixed length, start — UNDO to revert");
  assert.equal(b.D.preview().ok, true);
  b.D.undo(); b.D.preview();
  b.ctx.TrackFixes.fixAll = (d) => ({ design: d, applied: [], msgs: [] });   // nothing applies → the SAME object
  chipsIn(b.root, "FIX ALL")[0].click();
  assert.equal(b.D.state().undo, u0, "nothing applied, nothing committed");
  assert.match(msgText(b), /Nothing here can be fixed automatically/);
});

test("HOW TO: a third tab lists every HOWTO step, every input and the limits; the limits match the registry", () => {
  const b = bootScreen();
  openGreen(b);
  const tabs = walk(b.root).filter((e) => e.classList.contains("td-tab"));
  assert.deepEqual(tabs.map((t) => t.textContent), ["DESIGN", "MY CIRCUITS", "HOW TO"]);
  for (const t of tabs) assert.equal(t.getAttribute("role"), "tab");
  assert.equal(b.root.querySelector('[role="tablist"]').getAttribute("aria-label"), "Track Designer workspace");
  assert.deepEqual(tabs.map((t) => t.getAttribute("aria-controls")), ["td-pane-design", "td-pane-library", "td-pane-howto"]);
  assert.deepEqual(tabs.map((t) => t.tabIndex), [0, -1, -1]);
  const [design, lib, how] = panes(b);
  assert.equal(how.dataset.pane, "howto"); assert.equal(how.getAttribute("role"), "tabpanel");
  assert.deepEqual([design.getAttribute("aria-labelledby"), lib.getAttribute("aria-labelledby"), how.getAttribute("aria-labelledby")],
    [tabs[0].id, tabs[1].id, tabs[2].id]);
  assert.equal(how.hidden, true);
  tabs[2].click();
  assert.deepEqual([design.hidden, lib.hidden, how.hidden], [true, true, false]);
  assert.deepEqual(tabs.map((t) => t.getAttribute("aria-selected")), ["false", "false", "true"]);
  assert.deepEqual(tabs.map((t) => t.tabIndex), [-1, -1, 0]);
  assert.equal(b.root.dataset.pane, "howto", "phone layout can give the guide its own space");
  tabs[2].focus();
  const left = { type: "keydown", key: "ArrowLeft", preventDefault() {}, stopPropagation() {} };
  b.dom.dispatch(tabs[2], left);
  assert.equal(b.root.dataset.pane, "library", "ArrowLeft activates the previous designer tab");
  assert.equal(b.dom.document.activeElement, tabs[1], "tab focus follows activation");
  const home = { type: "keydown", key: "Home", preventDefault() {}, stopPropagation() {} };
  b.dom.dispatch(tabs[1], home);
  assert.equal(b.root.dataset.pane, "design", "Home activates the first designer tab");
  assert.equal(b.dom.document.activeElement, tabs[0]);
  const H = b.D.HOWTO;
  const tasks = walk(how).filter(e => e.dataset.helpTask);
  assert.deepEqual(tasks.map(e => e.dataset.helpTask), ["selection", "height", "scenery", "draw", "test"]);
  assert.equal(tasks[0].open, true);
  const history = b.D.state().undo;
  chipsIn(how, "OPEN SCENERY")[0].click();
  assert.equal(b.D.state().mode, "scenery");
  assert.equal(how.hidden, true);
  assert.equal(b.root.dataset.pane, "design");
  const live = walk(b.root).find(e => e.dataset.mapView === "scenery" && e.tagName === "BUTTON");
  assert.equal(live.getAttribute("aria-pressed"), "true");
  chipsIn(b.root, "OUTLINE")[0].click();
  assert.equal(live.getAttribute("aria-pressed"), "false");
  assert.equal(b.D.state().undo, history, "view and help navigation do not edit the circuit");
  tabs[2].click();
  const rows = walk(how).filter((e) => e.classList.contains("td-issue"));
  for (const r of rows) assert.equal(r.dataset.level, "info", "info rows, the CHECKS recipe");
  const text = rows.map((r) => r.textContent).join("\n");
  assert.equal(H.STEPS.length, 7);
  H.STEPS.forEach((st, i) => {
    assert.equal(st.n, i + 1);
    assert.ok(text.includes(st.n + " · " + st.title.toUpperCase() + " — " + st.text), "step " + st.n + " is listed");
    assert.ok(st.text.split(/(?<=[.?!])\s+(?=[A-Z])/).length <= 2, "≤ 2 sentences: " + st.title);
  });
  assert.deepEqual(plain(H.GESTURES.map((g) => g.input)), ["Touch", "Mouse", "Keyboard", "Gamepad"]);
  for (const g of H.GESTURES) assert.ok(text.includes(g.input.toUpperCase() + " — " + g.text));
  assert.ok(text.includes(H.LIMITS));
  const L = b.C.LIMITS, VL = b.V.LIMITS;
  assert.ok(H.LIMITS.includes(VL.lenMin / 1000 + "–" + VL.lenMax / 1000 + " km"), "lap length limits");
  assert.ok(H.LIMITS.includes(L.ptsMin + "–" + L.ptsMax + " points"), "point limits");
  assert.ok(H.LIMITS.includes(L.items + " saved circuits"), "library limit");
  tabs[0].click();
  assert.deepEqual([design.hidden, lib.hidden, how.hidden], [false, true, true]);
  // MY CIRCUITS empty: the note is a .td-empty that spans the full .td-grid.
  tabs[1].click();
  const empty = lib.querySelector(".td-empty");
  assert.ok(empty, "empty library copy");
  assert.match(empty.textContent, /No saved circuits yet/);
  assert.ok(empty.parentNode.classList.contains("td-grid"), "lives in the card grid");
});

test("the first-open card: shown once, HOW TO switches tab, GOT IT stores apex26.designerCoached; a later open has none", () => {
  const b = bootScreen();
  b.D.init(b.G, { custom: b.C, root: b.root });
  b.D.open();
  const design = panes(b)[0];
  const card = design.querySelector('[data-role="coach"]') || walk(design).find((e) => e.getAttribute && e.getAttribute("data-role") === "coach");
  assert.ok(card && card.classList.contains("td-group"), "coach card docks in the design pane (not over MODE/SHAPE)");
  const shape = walk(design).find((g) => g.children && [...g.children].some((c) => c.classList && c.classList.contains("td-chips") && c.children[0] && c.children[0].dataset && c.children[0].dataset.tool));
  assert.ok(shape, "1 SHAPE tools exist");
  assert.ok(design.children.indexOf(card) > design.children.indexOf(shape.parentNode || shape) || design.children.indexOf(card) > 0, "coach is below the tool groups");
  const note = card.children[0];
  assert.ok(note.classList.contains("td-issue")); assert.equal(note.dataset.level, "info");
  assert.match(note.textContent, /RANDOMISE gave you a circuit/);
  assert.match(note.textContent, /EDIT shapes the road/);
  assert.deepEqual(chipsIn(card).map((c) => c.textContent), ["HOW TO", "GOT IT"]);
  const u0 = b.D.state().undo;
  chipsIn(card, "HOW TO")[0].click();
  assert.equal(panes(b)[2].hidden, false, "HOW TO opens the guide");
  assert.equal(b.data.designerCoached, undefined, "…without dismissing the card");
  chipsIn(card, "GOT IT")[0].click();
  assert.equal(b.data.designerCoached, true, "GOT IT stores the flag");
  assert.ok(!design.contains(card), "…and removes the card");
  assert.equal(b.D.state().undo, u0, "UNDO / REDO untouched");
  b.D.close(); b.D.open();
  assert.equal(chipsIn(panes(b)[0], "GOT IT").length, 0, "no card on a later open");
  // Seen once is enough: a close without GOT IT stores the flag too.
  const b2 = bootScreen();
  b2.D.init(b2.G, { custom: b2.C, root: b2.root });
  b2.D.open();
  const card2 = panes(b2)[0].querySelector('[data-role="coach"]');
  // mini-dom keeps textContent on the leaf (the .td-issue), not the group.
  assert.ok(card2 && card2.children[0] && /RANDOMISE gave you/.test(card2.children[0].textContent));
  b2.D.close();
  assert.equal(b2.data.designerCoached, true);
  const b3 = bootScreen({ designerCoached: true });
  b3.D.init(b3.G, { custom: b3.C, root: b3.root });
  b3.D.open();
  assert.equal(chipsIn(panes(b3)[0], "GOT IT").length, 0);
});

test("the rail: per-tool hint under 1 SHAPE (the stage copy is hidden on a phone), the status line says it once, and the group labels", () => {
  const b = bootScreen();
  openGreen(b);
  const rail = b.root.querySelector(".td-rail"), stage = b.root.querySelector(".td-stage");
  const toolsGroup = panes(b)[0].children.find((g) => g.children.some((c) => c.children && c.children.some((t) => t.dataset && t.dataset.tool)));
  const hint = toolsGroup.querySelector(".td-hint"), stageHint = stage.querySelector(".td-hint");
  assert.ok(hint && stageHint && hint !== stageHint);
  assert.ok(toolsGroup && toolsGroup.children.some((c) => c.classList.contains("td-chips") && c.children.every((t) => t.dataset.tool)), "the hint sits in the TOOLS group");
  assert.match(hint.textContent, /^EDIT: POINT selects one/);
  // Phone/short-viewport layout of the hint, rail and stage is measured on a real page by the spec and the UI survey matrix, not pinned here as CSS text.
  for (const [tool, re] of [["draw", /^DRAW: draw one closed loop/], ["corner", /^CORNER: click a point to stamp/], ["hairpin", /^HAIRPIN: click a point/], ["straight", /^STRAIGHT: click a point/], ["select", /^EDIT: /]]) {
    b.D.setTool(tool);
    assert.match(hint.textContent, re, tool);
    assert.equal(stageHint.textContent, hint.textContent, "one string, two places");
    assert.equal(msgText(b), hint.textContent, "the status line says it once on a change");
  }
  b.D.setTool("select");
  const labels = () => panes(b)[0].children.map((g) => (g.children[0] && g.children[0].classList.contains("td-label") ? g.children[0] : walk(g).find((e) => e.classList.contains("td-label")))).filter(Boolean).map((l) => l.textContent);
  // MODE + numbered groups; ELEVATION / BANKING & KERBS / LOOK stay in the DOM (mode toggles visibility).
  // #1039: CORNERS stays in the rail so numbering never skips 1 → 3.
  assert.deepEqual(labels().slice(0, 7), ["SELECT POINTS", "SHAPE", "CORNERS", "ELEVATION", "BANKING & KERBS", "SCENERY", "ROAD"]);
  assert.ok(labels().includes("CHECKS"));
  const shapeG = panes(b)[0].children.find((g) => g.children[0] && g.children[0].textContent === "CORNERS");
  assert.ok(shapeG && !shapeG.hidden, "CORNERS group stays visible under EDIT/SELECT");
  assert.match(shapeG.querySelector(".td-hint").textContent, /^Pick STRAIGHT/);
  assert.deepEqual(chipsIn(b.root).filter((c) => c.dataset.mode).map((c) => c.dataset.mode), ["draw", "edit", "elevation", "scenery", "test"]);
  b.D.setMode("elevation");
  assert.equal(b.D.state().mode, "elevation");
  assert.match(hint.textContent, /^ELEVATION:/);
  b.D.setMode("edit");
  b.D.setTool("corner");
  const all = labels();
  const cornerLabel = all.find((t) => t.startsWith("CORNERS ·"));
  const m = cornerLabel && cornerLabel.match(/^CORNERS · CORNER R (\d+) m × 90° LEFT$/);
  assert.ok(m, cornerLabel || all.join("|"));
  chipsIn(b.root, "TURNS RIGHT")[0].click();
  const up = walk(b.root).find((e) => e.getAttribute && e.getAttribute("aria-label") === "RADIUS m up");
  up.click();
  assert.equal(labels().find((t) => t.startsWith("CORNERS ·")), "CORNERS · CORNER R " + (+m[1] + 5) + " m × 90° RIGHT", "live from the steppers");
  b.D.setTool("straight");
  assert.equal(labels().find((t) => t.startsWith("CORNERS ·")), "CORNERS · STRAIGHT 200 m");
});

test("the canvas's press-and-hold row: DELETE · START HERE · CLOSE act on that point, anchored at the press; a canvas press hides it; a stamp tool hands the canvas a ghost", () => {
  const b = bootScreen();
  let hooks = null;
  const toolCalls = [];
  const real = b.DC;
  b.ctx.DesignerCanvas = {
    create: (c, h) => {
      hooks = h;
      const api = real.create(c, h), set = api.setTool;
      api.setTool = (name, fn) => { toolCalls.push([name, fn]); return set(name); };
      return api;
    },
  };
  const d0 = openGreen(b);
  assert.equal(typeof hooks.onContext, "function", "the designer offers the hook");
  const row = b.root.querySelector(".td-ctx"), stage = b.root.querySelector(".td-stage");
  assert.ok(stage.children.includes(row), "anchored in the stage"); assert.equal(row.hidden, true);
  assert.ok(row.classList.contains("td-chips"));
  hooks.onContext(5, { x: 600, y: 50 });
  assert.equal(row.hidden, false);
  assert.equal(b.D.state().sel, 5, "the point is selected");
  assert.deepEqual([row.style.right, row.style.top, row.style.left, row.style.bottom], ["40px", "50px", "", ""], "opens away from the right edge (canvas 640 × 400)");
  assert.equal(row.getAttribute("aria-label"), "Point 6");
  chipsIn(row, "DELETE")[0].click();
  assert.equal(row.hidden, true);
  assert.equal(b.D.state().design.pts.length, d0.pts.length - 1);
  assert.deepEqual(plain(b.D.state().design.pts[5]), plain(d0.pts[6]), "point 6 (index 5) went");
  const before = plain(b.D.state().design.pts);
  hooks.onContext(4, { x: 10, y: 390 });
  assert.deepEqual([row.style.left, row.style.bottom], ["10px", "10px"], "opens away from the bottom edge");
  chipsIn(row, "START HERE")[0].click();
  assert.deepEqual(plain(b.D.state().design.pts[0]), before[4], "START HERE on that point");
  b.ctx.CssZoom = { of: () => 1.15, viewportRect: (el) => el.getBoundingClientRect() };
  b.root.currentCSSZoom = 1.15;   // what an engine whose CssZoom.of() reads 1.15 carries
  const mapCanvas = b.root.querySelector("canvas");
  Object.defineProperty(mapCanvas, "offsetTop", { value: 46, configurable: true });
  Object.defineProperty(stage, "clientHeight", { value: 500, configurable: true });
  hooks.onContext(5, { x: 600, y: 50 });
  assert.deepEqual(
    [row.style.right, row.style.top, row.style.left, row.style.bottom],
    ["118px", "89px", "", ""],
    "at UI zoom 1.15 and below the toolbar the menu sits in stage-local CSS px",
  );
  hooks.onContext(0, { x: 100, y: 100 });
  assert.equal(chipsIn(row, "START HERE")[0].disabled, true, "the start itself cannot be the new start");
  chipsIn(row, "CLOSE")[0].click();
  assert.equal(row.hidden, true);
  hooks.onContext(3, { x: 100, y: 100 });
  const canvas = b.root.querySelector("canvas");
  b.dom.dispatch(canvas, { type: "pointerdown", pointerId: 7, clientX: 5, clientY: 5 });
  b.dom.dispatch(canvas, { type: "pointercancel", pointerId: 7 });
  assert.equal(row.hidden, true, "the next press on the canvas hides it");
  for (const mode of ["scenery", "elevation", "test", "draw"]) {
    b.D.setMode("edit"); hooks.onContext(3, { x: 100, y: 100 });
    const points = plain(b.D.state().design.pts);
    b.D.setMode(mode);
    assert.equal(row.hidden, true, "switch to " + mode + " dismisses point actions");
    chipsIn(row, "DELETE")[0].click();
    assert.deepEqual(plain(b.D.state().design.pts), points, "stale action cannot delete a point");
  }
  b.D.setMode("edit");
  hooks.onContext(3, { x: 100, y: 100 });
  b.D.close();
  assert.equal(row.hidden, true, "closing the screen hides it");
  hooks.onContext(999, { x: 1, y: 1 });
  assert.equal(row.hidden, true, "an index off the loop is ignored");
  // The ghost: a stamp tool passes previewFn(i) → absolute world points from point i.
  b.D.open();
  b.D.setTool("corner");
  const [name, fn] = toolCalls[toolCalls.length - 1];
  assert.equal(name, "corner"); assert.equal(typeof fn, "function");
  const pts = b.D.state().design.pts, g = fn(3);
  assert.deepEqual(plain(g.pts[0]), plain(pts[3]), "the ghost starts on the point");
  assert.ok(g.pts.length > 3, "…and runs the corner");
  assert.equal(fn(-1), null);
  b.D.setTool("select");
  assert.equal(toolCalls[toolCalls.length - 1][1], undefined, "SELECT clears the ghost");
});

/** UI SIZE on a canvas laid out at local (x, y, w × h), read through the real CssZoom.
 *  `old` = Safari < 26.4: the box comes without the zoom and there is no currentCSSZoom; else a visual-rect engine. */
function zoomPage(b, canvas, zoom, old, [x, y, w, h]) {
  class Rect { constructor(left, top, width, height) { Object.assign(this, { x: left, y: top, left, top, width, height }); } }
  const create = b.dom.document.createElement;
  b.dom.document.createElement = (tag) => {
    const el = create(tag);
    if (tag === "div") el.getBoundingClientRect = () => (old ? new Rect(0, 0, 100, 50) : new Rect(0, 0, 200, 100));   // CssZoom's zoom: 2 probe
    return el;
  };
  b.ctx.DOMRect = Rect;
  b.ctx.getComputedStyle = (el) => ({ zoom: el === b.root ? String(zoom) : "1" });
  vm.runInContext(read("js/ui/css-zoom.js"), b.ctx, { filename: absSrc("js/ui/css-zoom.js") });
  if (!old) b.root.currentCSSZoom = canvas.currentCSSZoom = zoom;
  const k = old ? 1 : zoom;
  canvas._rect = new Rect(x * k, y * k, w * k, h * k);
  defineAll(canvas, { clientWidth: w, clientHeight: h, offsetWidth: w, offsetHeight: h });
}
const defineAll = (el, o) => { for (const [k, value] of Object.entries(o)) Object.defineProperty(el, k, { value, configurable: true }); };

for (const [name, old] of [["visual-rect engine", false], ["Safari < 26.4", true]]) {
  test(`UI SIZE 115%: a tap on the map picks the point under the finger (${name}) (#15547)`, () => {
    const b = bootScreen(), Z = 1.15, picks = [];
    const canvas = b.dom.document.createElement("canvas");
    b.root.appendChild(canvas);
    zoomPage(b, canvas, Z, old, [20, 30, 640, 400]);
    const cv = b.DC.create(canvas, { onPick: (i) => picks.push(i) }), pts = ellipse(24, 300, 200);
    cv.setPoints(pts);
    cv.resize();
    const v = cv.view();
    assert.deepEqual([v.w, v.h], [736, 460], "the map is as wide as it is painted");
    for (const i of [0, 7, 15]) {
      const at = { pointerId: 1, pointerType: "mouse", clientX: 20 * Z + (v.cx - pts[i][0]) * v.scale + v.w / 2, clientY: 30 * Z + (v.cz - pts[i][1]) * v.scale + v.h / 2 };
      b.dom.dispatch(canvas, Object.assign({ type: "pointerdown" }, at));
      b.dom.dispatch(canvas, Object.assign({ type: "pointerup" }, at));
      assert.equal(picks.at(-1), i, "the finger is on point " + i);
    }
  });

  test(`UI SIZE 115%: a tap on the elevation strip picks the grip under the finger (${name}) (#15547)`, () => {
    const b = bootScreen(), Z = 1.15, W = 640, H = 72, d = design();
    let arcs = [];
    const canvas = b.dom.document.createElement("canvas");
    canvas.getContext = () => new Proxy({}, {
      get: (t, k) => (k === "arc" ? (x, y, r) => arcs.push({ x, y, r }) : k === "clearRect" ? () => { arcs = []; } : k === "measureText" ? () => ({ width: 6 }) : () => {}),
      set: () => true,
    });
    b.root.appendChild(canvas);
    zoomPage(b, canvas, Z, old, [20, 30, W, H]);
    const pr = b.ctx.DesignerProfile.create(canvas, {});
    pr.setBuilt(b.ctx.TrackValidate.check(d).tr, d.pts);
    pr.setHeights(d.pts.map(() => 0));
    pr.resize();
    const grips = arcs.filter((a) => a.r >= 7 && a.r <= 20);
    assert.equal(grips.length, d.pts.length, "one grip per point");
    for (const i of [1, 4, d.pts.length - 2]) {
      const at = { pointerId: 1, pointerType: "touch", clientX: (20 + grips[i].x) * Z, clientY: (30 + grips[i].y) * Z };
      b.dom.dispatch(canvas, Object.assign({ type: "pointerdown" }, at));
      b.dom.dispatch(canvas, Object.assign({ type: "pointerup" }, at));
      assert.equal(pr.selected(), i, "the finger is on grip " + i);
    }
  });
}

// Short landscape (css/editor.css): the toolbar is a second column of the stage, so the stage is wider than the map.
for (const [name, zoom, old] of [["100%", 1, false], ["115%, visual-rect engine", 1.15, false], ["115%, Safari < 26.4", 1.15, true]]) {
  test(`the hold menu opens at the press beside a toolbar column (UI SIZE ${name}) (#15547)`, () => {
    const b = bootScreen();
    let hooks = null;
    const real = b.DC;
    b.ctx.DesignerCanvas = { create: (c, h) => { hooks = h; return real.create(c, h); } };
    openGreen(b);
    const row = b.root.querySelector(".td-ctx"), stage = b.root.querySelector(".td-stage"), canvas = b.root.querySelector("canvas");
    zoomPage(b, canvas, zoom, old, [0, 0, 640, 400]);
    defineAll(canvas, { offsetLeft: 0, offsetTop: 0 });
    defineAll(stage, { clientWidth: 724, clientHeight: 460 });   // 640 map + 8 gap + 76 toolbar; the profile strip below
    const seat = () => [row.style.left, row.style.right, row.style.top, row.style.bottom];
    hooks.onContext(5, { x: 600 * zoom, y: 50 * zoom });
    assert.deepEqual(seat(), ["", "124px", "50px", ""], "right half: measured from the stage's edge, 724 - 600");
    hooks.onContext(5, { x: 330 * zoom, y: 210 * zoom });
    assert.deepEqual(seat(), ["", "394px", "", "250px"], "just past the middle of the map");
    hooks.onContext(5, { x: 310 * zoom, y: 190 * zoom });
    assert.deepEqual(seat(), ["310px", "", "190px", ""], "left half: from the press");
  });
}

// ── Insight (js/editor/insight.js): TURNS, SPEED, TRACK OF THE DAY, START FROM ──
const turnsList = (b) => walk(b.root).find((e) => e.getAttribute && e.getAttribute("aria-label") === "Corners, in driving order");

test("TURNS: one info row per corner; a row selects its span, prefills the tool and REPLACE re-stamps it green", () => {
  const b = bootScreen();
  openGreen(b);
  const st = b.D.state(), list = turnsList(b);
  assert.equal(list.getAttribute("aria-label"), "Corners, in driving order");
  assert.ok(st.corners.length >= 3, st.corners.length + " corners");
  assert.equal(list.children.length, st.corners.length, "one row per corner");
  for (const li of list.children) {
    assert.equal(li.dataset.level, "info"); assert.equal(li.tabIndex, 0);
    assert.match(li.textContent, /^T\d+ · (LEFT|RIGHT) \d+° · R \d+ m · \d+ km\/h · \d+ m$/);
  }
  const c = st.corners[1], u0 = st.undo, dir = c.fit.dir < 0 ? "RIGHT" : "LEFT";
  list.children[1].click();
  let now = b.D.state();
  assert.deepEqual([now.sel, now.span, now.tool], [c.i0, c.i1, c.fit.kind], "the row's span, the fitted tool");
  assert.ok(now.sel !== now.span && !(now.span > 0 && now.span < now.sel), "point 0 is never inside the span");
  const label = walk(panes(b)[0]).find((e) => e.classList.contains("td-label") && /^CORNERS/.test(e.textContent));
  assert.equal(label.textContent, c.fit.kind === "corner" ? "CORNERS · CORNER R " + c.fit.R + " m × " + c.fit.deg + "° " + dir : "CORNERS · HAIRPIN R " + c.fit.R + " m " + dir);
  assert.equal(now.design.pts.length, st.design.pts.length, "selecting changes nothing");
  assert.equal(now.undo, u0);
  const replace = chipsIn(b.root, "REPLACE THE SELECTED SPAN")[0];
  assert.ok(replace, "CORNERS offers REPLACE THE SELECTED SPAN");
  replace.click();
  const v = b.D.preview();
  assert.equal(v.red, 0, "the re-stamped turn is green: " + v.issues.map((i) => i.code + ":" + i.level).join(","));
  assert.equal(b.D.state().undo, u0 + 1, "one UNDO entry");
  // Keyboard: Enter on a row is the same press.
  const first = turnsList(b).children[0], c0 = b.D.state().corners[0];
  b.dom.dispatch(first, { type: "keydown", key: "Enter" });
  assert.deepEqual([b.D.state().sel, b.D.state().span], [c0.i0, c0.i1]);
});

test("4 DETAILS: RANDOMISE · TRACK OF THE DAY · START FROM… over the edit row, which ends in SPEED then TEST HERE (#766)", () => {
  const b = bootScreen();
  openGreen(b);
  const design = panes(b)[0];
  assert.equal(chipsIn(design, "RANDOMISE").length, 1, "RANDOMISE moved, not copied");
  const seedRow = chipsIn(design, "RANDOMISE")[0].parentNode;
  assert.deepEqual(seedRow.children.map((c) => c.textContent), ["RANDOMISE", "TRACK OF THE DAY", "START FROM…"]);
  const speed = chipsIn(design, "SPEED")[0], editRow = speed.parentNode;
  assert.deepEqual(editRow.children.map((c) => c.textContent), ["REVERSE", "START HERE", "DELETE POINT", "PREV POINT", "NEXT POINT", "SELECT END", "SPEED", "TEST HERE"]);
  // UNDO / REDO / FIT live on the stage toolbar (not buried under DETAILS).
  const toolbar = b.root.querySelector('.td-chips[data-role="toolbar"]');
  assert.ok(toolbar, "stage toolbar");
  assert.deepEqual([...toolbar.children].map((c) => c.textContent), ["UNDO", "REDO", "FIT VIEW", "OUTLINE", "LIVE SCENERY", "HEIGHT"]);
  // SPEED: a toggle the canvas paints from.
  assert.equal(speed.getAttribute("aria-pressed"), "false"); assert.equal(b.D.state().heat, false);
  speed.click();
  assert.equal(speed.getAttribute("aria-pressed"), "true"); assert.equal(b.D.state().heat, true);
  speed.click();
  assert.equal(speed.getAttribute("aria-pressed"), "false"); assert.equal(b.D.state().heat, false);
  // TRACK OF THE DAY: the day's seed, the same loop on a second press.
  chipsIn(design, "TRACK OF THE DAY")[0].click();
  const a = plain(b.D.state().design.pts);
  assert.match(msgText(b), /^Track of the day \(\d{4}-\d{2}-\d{2}\) — seed \d+$/);
  assert.equal(b.D.trackOfTheDay(), true);
  assert.deepEqual(plain(b.D.state().design.pts), a, "deterministic for the day");
  assert.equal(b.D.state().design.seed >>> 0, b.D.state().design.seed);
});

test("HEIGHT maps engine elevation, survives scenery and undo, and excludes SPEED without editing the design", () => {
  const b = bootScreen(); openGreen(b);
  const before = plain(b.D.state());
  const height = chipsIn(b.root, "HEIGHT")[0];
  b.D.setMode("elevation");
  assert.equal(height.getAttribute("aria-pressed"), "true");
  assert.equal(b.D.state().elevationHeat, true);
  assert.deepEqual(plain(b.D.state().design), before.design);
  assert.equal(b.D.state().undo, before.undo);
  b.D.applyElevPreset("hilly"); b.D.preview();
  b.D.setMode("scenery");
  assert.equal(b.D.state().elevationHeat, true);
  b.D.undo(); b.D.preview();
  assert.deepEqual(plain(b.D.state().design.heights), before.design.heights);
  assert.equal(b.D.state().elevationHeat, true);
  b.D.toggleHeat(true);
  assert.equal(height.getAttribute("aria-pressed"), "false");
  assert.equal(b.D.state().heat, true);
  height.click();
  assert.equal(b.D.state().heat, false);
  assert.equal(b.D.state().elevationHeat, true);
  height.click();
  assert.equal(b.D.state().elevationHeat, false);
});

test("START FROM…: a card per shipped circuit; a pick traces it into a new design, one UNDO away", () => {
  const b = bootScreen();
  const d0 = openGreen(b);
  const design = panes(b)[0], from = chipsIn(design, "START FROM…")[0];
  const grid = walk(design).find((e) => e.classList.contains("td-grid"));
  assert.equal(grid.hidden, true, "closed until asked");
  from.click();
  assert.equal(grid.hidden, false); assert.equal(from.getAttribute("aria-expanded"), "true");
  const shipped = b.Tracks.LIST.filter((t) => !t.custom);
  assert.equal(grid.children.length, shipped.length, "one card per shipped circuit");
  for (const card of grid.children) {
    assert.ok(card.classList.contains("td-card"));
    assert.equal(card.children[0].tagName, "CANVAS"); assert.equal(card.children[0].getAttribute("aria-hidden"), "true");
    assert.match(card.children[1].textContent, /^\d+\.\d\d km · \d+ corners$/);
  }
  const u0 = b.D.state().undo;
  chipsIn(grid, "MONZA")[0].click();
  const st = b.D.state();
  assert.equal(st.design.name, "MONZA REMIX");
  assert.ok(st.design.pts.length >= 60 && st.design.pts.length <= 120, st.design.pts.length + " points");
  assert.equal(st.design.originId, undefined, "SAVE adds a new circuit");
  assert.deepEqual(plain([st.design.hwZones, st.design.bankZones, st.design.elevations, st.design.bridges]), [[], [], [], []]);
  assert.equal(st.undo, u0 + 1);
  assert.equal(grid.hidden, true, "the cards fold away");
  const v = b.D.preview();
  assert.equal(v.red, 0, "Monza traces green: " + v.issues.map((i) => i.code + ":" + i.level).join(","));
  const real = b.Tracks.buildCenterline(shipped.find((t) => t.id === "monza"), { line: false }).total;
  assert.ok(Math.abs(v.tr.total / real - 1) < 0.03, "Monza's length: " + Math.round(v.tr.total) + " vs " + Math.round(real));
  assert.equal(b.D.undo(), true);
  assert.deepEqual(plain(b.D.state().design.pts), d0.pts, "UNDO brings the design back");
  assert.equal(b.D.startFrom("custom-nope"), false);
});

test("START FROM hydrates a metadata-only pick and revokes stale replacements", async () => {
  const b = bootScreen(); openGreen(b);
  const idx = b.Tracks.LIST.findIndex((d) => d.id === "monza"), full = b.Tracks.LIST[idx];
  const stub = () => ({ id: full.id, name: full.name, _metaOnly: true });
  const reset = () => { b.Tracks.LIST[idx] = stub(); };
  reset();
  assert.throws(() => b.ctx.TrackInsight.fromCircuit(b.Tracks.LIST[idx]), "metadata cannot be traced before hydration");
  let release, calls = 0;
  b.G.ensureCircuit = (i) => { assert.equal(i, idx); calls++; return new Promise((resolve) => { release = () => { Object.assign(b.Tracks.LIST[idx], full); delete b.Tracks.LIST[idx]._metaOnly; resolve(); }; }); };
  const before = plain(b.D.state().design), order = b.Tracks.LIST.map((d) => d.id);
  const pending = b.D.startFrom("monza"); await Promise.resolve();
  assert.deepEqual(plain(b.D.state().design), before, "waiting does not replace the working circuit");
  release(); assert.equal(await pending, true);
  assert.equal(b.D.state().design.name, "MONZA REMIX");
  assert.deepEqual(b.Tracks.LIST.map((d) => d.id), order, "hydration preserves saved order");
  assert.equal(b.D.undo(), true); assert.deepEqual(plain(b.D.state().design.pts), before.pts);
  for (const change of [() => b.D.setName("EDIT WHILE LOADING"), () => b.D.close(), () => b.D.startFrom("spa")]) {
    b.D.open(); reset(); const next = b.D.startFrom("monza"); await Promise.resolve();
    change(); const retained = plain(b.D.state().design); release();
    assert.equal(await next, false); assert.deepEqual(plain(b.D.state().design), retained);
  }
  b.D.open(); reset(); const retained = plain(b.D.state().design);
  b.G.ensureCircuit = () => Promise.reject(new Error("offline"));
  assert.equal(await b.D.startFrom("monza"), false);
  assert.deepEqual(plain(b.D.state().design), retained, "load failure preserves unsaved edits");
  assert.equal(calls, 4);
  b.D.close();
});

// Hydration may finish while a gesture is still live. startFrom waits for the
// map/profile to go idle, then re-checks the generation so a deliberate move
// revokes and a selection-only tap still applies (#6031).
for (const gesture of ["map", "profile", "draw"]) for (const move of [true, false]) test(`pending START FROM ${move ? "yields to an in-progress " : "survives a selection-only "}${gesture} gesture`, async () => {
  const b = bootScreen(), captured = {}, arcs = [];
  for (const [global, key] of [["DesignerCanvas", "map"], ["DesignerProfile", "profile"]]) {
    const real = b.ctx[global];
    b.ctx[global] = Object.assign({}, real, { create(c, hooks) {
      captured[key] = { canvas: c };
      if (key === "profile") {
        c._rect = { left: 0, top: 0, width: 640, height: 72 };
        const get = c.getContext;
        c.getContext = (...args) => { const g = get(...args); return new Proxy(g, { get(target, k) {
          if (k === "arc") return (x, y, r) => arcs.push({ x, y, r });
          if (k === "clearRect") return () => { arcs.length = 0; };
          return target[k];
        } }); };
      }
      const api = real.create(c, hooks); captured[key].api = api; return api;
    } });
  }
  openGreen(b); b.D.setMode(gesture === "profile" ? "elevation" : gesture === "draw" ? "draw" : "edit");
  b.D.preview();
  const before = plain(b.D.state().design), undo = b.D.state().undo;
  const idx = b.Tracks.LIST.findIndex(d => d.id === "monza"), full = b.Tracks.LIST[idx];
  b.Tracks.LIST[idx] = { id: full.id, name: full.name, _metaOnly: true };
  let release;
  b.G.ensureCircuit = () => new Promise(resolve => { release = () => { Object.assign(b.Tracks.LIST[idx], full); delete b.Tracks.LIST[idx]._metaOnly; resolve(); }; });
  const pending = b.D.startFrom("monza"); await Promise.resolve();
  const h = captured[gesture === "profile" ? "profile" : "map"];
  h.api.resize();
  const fire = (type, x, y) => b.dom.dispatch(h.canvas, { type, pointerId: 1, pointerType: "mouse", button: 0, clientX: x, clientY: y });
  let x, y;
  if (gesture === "profile") { const grip = arcs.slice(-before.pts.length)[4]; x = grip.x; y = 36; }
  else { h.api.fit(); const v = h.api.view(), p = before.pts[4]; x = (v.cx - p[0]) * v.scale + v.w / 2; y = (v.cz - p[1]) * v.scale + v.h / 2; }
  fire("pointerdown", x, y);
  if (move) {
    fire("pointermove", x + 30, y - 15);
    if (gesture === "draw") fire("pointermove", x + 60, y + 30);
  }
  assert.deepEqual(plain(b.D.state().design), before, "live gesture has not committed");
  release();
  fire("pointerup", x + 60, y + 30);
  assert.equal(await pending, !move, "only a deliberate mutation revokes the pending replacement");
  const after = b.D.state();
  assert.equal(after.design.name, move ? before.name : "MONZA REMIX");
  assert.equal(after.undo, undo + 1, "one gesture or replacement remains one undo transaction");
  assert.equal(b.D.undo(), true);
  assert.deepEqual(plain(b.D.state().design.pts), before.pts);
  assert.deepEqual(plain(b.D.state().design.heights), before.heights);
  b.D.close();
});

// Hydration between pointerdown and the drag threshold used to apply the remix
// under the finger; the drag then mutated MONZA REMIX (#6031 press-window).
test("pending START FROM yields when hydrate finishes during a map press before the drag arms", async () => {
  const b = bootScreen(), captured = {};
  const real = b.ctx.DesignerCanvas;
  b.ctx.DesignerCanvas = Object.assign({}, real, { create(c, hooks) {
    const api = real.create(c, hooks); captured.map = { canvas: c, api }; return api;
  } });
  openGreen(b); b.D.setMode("edit"); b.D.setSelectionMode("point"); b.D.preview();
  const before = plain(b.D.state().design), undo = b.D.state().undo;
  const idx = b.Tracks.LIST.findIndex(d => d.id === "monza"), full = b.Tracks.LIST[idx];
  b.Tracks.LIST[idx] = { id: full.id, name: full.name, _metaOnly: true };
  let release;
  b.G.ensureCircuit = () => new Promise(resolve => { release = () => { Object.assign(b.Tracks.LIST[idx], full); delete b.Tracks.LIST[idx]._metaOnly; resolve(); }; });
  const pending = b.D.startFrom("monza"); await Promise.resolve();
  const h = captured.map; h.api.resize(); h.api.fit();
  const v = h.api.view(), p = before.pts[4];
  const x = (v.cx - p[0]) * v.scale + v.w / 2, y = (v.cz - p[1]) * v.scale + v.h / 2;
  const fire = (type, cx, cy) => b.dom.dispatch(h.canvas, { type, pointerId: 1, pointerType: "mouse", button: 0, clientX: cx, clientY: cy });
  fire("pointerdown", x, y);
  release();
  fire("pointermove", x + 30, y - 15);
  fire("pointerup", x + 60, y + 30);
  assert.equal(await pending, false, "a press that becomes a drag revokes even when hydrate won the race");
  assert.equal(b.D.state().design.name, before.name);
  assert.notDeepEqual(plain(b.D.state().design.pts), before.pts);
  assert.equal(b.D.state().undo, undo + 1);
  assert.equal(b.D.undo(), true);
  assert.deepEqual(plain(b.D.state().design.pts), before.pts);
  b.D.close();
});

// A Loading / SW reflow used to re-fit (#6000) under stale aim coords so the
// press missed into a pan: no onBegin, startFrom resolved true (#6031).
test("pending START FROM holdFit keeps a pre-reflow map aim on the grip after a large resize", async () => {
  const b = bootScreen(), captured = {};
  const real = b.ctx.DesignerCanvas;
  b.ctx.DesignerCanvas = Object.assign({}, real, { create(c, hooks) {
    const api = real.create(c, hooks); captured.map = { canvas: c, api }; return api;
  } });
  openGreen(b); b.D.setMode("edit"); b.D.setSelectionMode("point"); b.D.preview();
  const before = plain(b.D.state().design);
  const idx = b.Tracks.LIST.findIndex(d => d.id === "monza"), full = b.Tracks.LIST[idx];
  b.Tracks.LIST[idx] = { id: full.id, name: full.name, _metaOnly: true };
  let release;
  b.G.ensureCircuit = () => new Promise(resolve => { release = () => { Object.assign(b.Tracks.LIST[idx], full); delete b.Tracks.LIST[idx]._metaOnly; resolve(); }; });
  const pending = b.D.startFrom("monza"); await Promise.resolve();
  const h = captured.map;
  h.canvas._rect = { left: 0, top: 0, right: 640, bottom: 400, width: 640, height: 400 };
  h.api.resize(); h.api.fit();
  const v1 = h.api.view(), p = before.pts[4];
  const at = { x: (v1.cx - p[0]) * v1.scale + v1.w / 2, y: (v1.cz - p[1]) * v1.scale + v1.h / 2 };
  h.canvas._rect = { left: 0, top: 0, right: 900, bottom: 600, width: 900, height: 600 };
  h.api.resize();
  const v2 = h.api.view();
  assert.equal(v2.scale, v1.scale, "holdFit skipped the re-fit");
  const fire = (type, cx, cy) => b.dom.dispatch(h.canvas, { type, pointerId: 1, pointerType: "mouse", button: 0, clientX: cx, clientY: cy });
  fire("pointerdown", at.x, at.y);
  fire("pointermove", at.x + 30, at.y - 15);
  release();
  fire("pointerup", at.x + 60, at.y + 30);
  assert.equal(await pending, false, "stale pre-reflow aim still hits the grip and revokes");
  assert.equal(b.D.state().design.name, before.name);
  b.D.close();
});

// START FROM pinned every shipped circuit's whole centreline (~4 MB) for the page
// once the panel opened; a card strokes a 160×110 outline, so only that is kept.
test("START FROM… memoises a small outline per circuit, not its whole centreline", async () => {
  const b = bootScreen();
  openGreen(b);
  const design = panes(b)[0], from = chipsIn(design, "START FROM…")[0];
  from.click();
  const shipped = b.Tracks.LIST.filter((t) => !t.custom).length;
  for (let i = 0; i < shipped * 4 && b.D.state().thumbs.cached < shipped; i++) await new Promise((r) => setTimeout(r, 0));
  const th = b.D.state().thumbs;
  assert.equal(th.cached, shipped, "every card drew");
  assert.ok(th.maxPts > 32 && th.maxPts <= 256, "an outline of at most 256 points: " + th.maxPts);
});

/** The real title boot: every shipped circuit a picker stub until G.ensureCircuit(idx) hydrates it. */
function metaOnlyLIST(b) {
  const full = new Map(), calls = [];
  b.Tracks.LIST.forEach((d, i) => { if (!d.custom) { full.set(i, d); b.Tracks.LIST[i] = { id: d.id, name: d.name, lengthKm: d.lengthKm, _metaOnly: true }; } });
  b.G.ensureCircuit = (i) => { calls.push(i); return new Promise((resolve) => setTimeout(() => { Object.assign(b.Tracks.LIST[i], full.get(i)); delete b.Tracks.LIST[i]._metaOnly; resolve(); }, 0)); };
  return { full, calls };
}
test("START FROM… cards hydrate a metadata-only circuit before drawing its outline and corner count", async () => {
  const b = bootScreen(); openGreen(b); const { full } = metaOnlyLIST(b);
  chipsIn(panes(b)[0], "START FROM…")[0].click();
  const shipped = full.size;
  for (let i = 0; i < shipped * 8 && b.D.state().thumbs.cached < shipped; i++) await new Promise((r) => setTimeout(r, 0));
  assert.equal(b.D.state().thumbs.cached, shipped, "every card drew from a hydrated circuit");
  const metas = walk(b.root).filter((e) => e.classList.contains("td-card-meta") && / corners$/.test(e.textContent));
  for (const [, d] of full) assert.ok(metas.some((m) => m.textContent.endsWith(" · " + d.turns.length + " corners")), d.id + " shows its " + d.turns.length + " corners");
  b.D.close();
});

test("SPAN WIDTH with no range never says shift-click to a touch player (#15718)", () => {
  for (const coarse of [false, true]) {
    const b = bootScreen();
    b.ctx.matchMedia = b.ctx.window.matchMedia = (q) => ({ matches: coarse && q === "(pointer: coarse)", addEventListener() {} });
    openGreen(b); b.D.setMode("edit");
    walk(b.root).find((e) => e.id === "td-spanw-up").click();
    assert.match(msgText(b), coarse ? /tap RANGE, then two points/ : /shift-click a second/);
  }
});

// ── Authoring: SPIRAL m, SPAN WIDTH m, the SELECTED TURN's BANK ° ──
const rowOf = (root, label) => walk(root).find((e) => e.classList.contains("td-row") && e.children[0] && e.children[0].textContent === label);
const stepBy = (row, n) => { const b = row.children[n > 0 ? 3 : 1]; for (let i = 0; i < Math.abs(n); i++) b.click(); };
/** Boot with the canvas hooks in hand (a span is a tap and a shift-tap; an insert is onChange). */
function bootHooked() {
  const b = bootScreen();
  const real = b.DC;
  b.ctx.DesignerCanvas = { create: (c, h) => { b.hooks = h; return real.create(c, h); }, thumb: real.thumb };
  return b;
}
const cumOf = (p) => { const c = [0]; for (let i = 0; i < p.length; i++) { const a = p[i], q = p[(i + 1) % p.length]; c.push(c[i] + Math.hypot(q[0] - a[0], q[1] - a[1])); } return c; };

test("SPIRAL m: a stepper for CORNER / HAIRPIN / CHICANE / S-BEND only, 0–80 in 5s, named in the label and carried by STAMP", () => {
  const b = bootScreen();
  openGreen(b);
  const row = rowOf(b.root, "SPIRAL m");
  assert.ok(row, "the row exists");
  assert.match(row.parentNode.children[0].textContent, /^CORNERS/, "inside CORNERS");
  for (const [tool] of b.D.TOOLS) {
    b.D.setTool(tool);
    const curved = ["corner", "hairpin", "chicane", "sbend"].includes(tool);
    assert.equal(!row.hidden && !row.parentNode.hidden, curved, tool + (curved ? " shows" : " hides") + " SPIRAL m");
  }
  b.D.setTool("corner");
  const val = row.children[2];
  assert.equal(val.textContent, "0");
  stepBy(row, 3); assert.equal(val.textContent, "15");
  stepBy(row, 30); assert.equal(val.textContent, "80", "clamps at 80");
  const label = () => walk(panes(b)[0]).find((e) => e.classList.contains("td-label") && /^CORNERS/.test(e.textContent)).textContent;
  assert.match(label(), /^CORNERS · CORNER R \d+ m × \d+° (LEFT|RIGHT) · SPIRAL 80 m$/);
  b.D.setTool("hairpin"); assert.equal(val.textContent, "80", "the value rides across the curved tools");
  stepBy(row, -30); assert.equal(val.textContent, "0", "clamps at 0");
  assert.doesNotMatch(label(), /SPIRAL/, "no spiral, no mention");
  // STAMP lays the spiral down: the same anchor with and without differs, one UNDO each.
  // (The hairpin left R at 25: a 60° arc that short has no room for two spirals.)
  b.D.setTool("corner");
  stepBy(rowOf(b.root, "RADIUS m"), 7); stepBy(rowOf(b.root, "ANGLE °"), 6);
  assert.match(label(), /^CORNERS · CORNER R 60 m × 90° /);
  const d0 = plain(b.D.state().design);
  assert.equal(b.D.applyStamp(3, 3), true);
  const flat = plain(b.D.state().design.pts);
  assert.equal(b.D.undo(), true);
  stepBy(row, 8);
  assert.equal(b.D.applyStamp(3, 3), true);
  const spiral = plain(b.D.state().design.pts);
  assert.notDeepEqual(spiral, flat, "SPIRAL 40 m changes the stamp");
  assert.deepEqual(spiral.slice(0, 4), d0.pts.slice(0, 4), "upstream of the anchor nothing moves");
});

test("SPAN WIDTH m: one hwZone on the span's control points, merged on repeat, cleared at the base width, capped at 24, carried by an insert and a delete", () => {
  const b = bootHooked();
  const d0 = openGreen(b);
  const row = rowOf(b.root, "SPAN WIDTH m"), val = row.children[2];
  const details = row.parentNode;
  assert.ok(/^ROAD/.test(details.children[0].textContent), "in 4 DETAILS");
  assert.equal(details.children[details.children.indexOf(rowOf(b.root, "HALF-WIDTH m")) + 1], row, "right under HALF-WIDTH");
  assert.equal(row.getAttribute("aria-disabled"), "true", "no span: disabled");
  assert.equal(row.children[1].getAttribute("aria-disabled"), "true");
  assert.equal(val.textContent, "—");
  stepBy(row, -1);
  assert.match(msgText(b), /^Select a span first/);
  assert.deepEqual(plain(b.D.state().design.hwZones), []);
  // A span: tap point 5, shift-tap point 9.
  b.hooks.onPick(5, {}); b.hooks.onPick(9, { shiftKey: true });
  assert.deepEqual([b.D.state().sel, b.D.state().span], [5, 9]);
  assert.equal(row.getAttribute("aria-disabled"), "false");
  assert.equal(val.textContent, d0.baseHW.toFixed(1));
  const u0 = b.D.state().undo;
  stepBy(row, -10);
  let d = b.D.state().design;
  assert.equal(d.hwZones.length, 1, "ten presses, one zone");
  const z = d.hwZones[0], hw = Math.round((d0.baseHW - 1) * 10) / 10;
  assert.equal(z.hw, hw); assert.equal(val.textContent, hw.toFixed(1));
  assert.equal(z.ease, 0.025, "a 1 m step tapers over the engine's default");
  assert.equal(b.D.state().undo, u0 + 10, "one UNDO per press");
  assert.deepEqual(plain(d.pts), d0.pts, "no point moves");
  samePlace(pointAt(d.pts, z.s0), d.pts[5], 1e-6, "s0 on point 6"); samePlace(pointAt(d.pts, z.s1), d.pts[9], 1e-6, "s1 on point 10");
  // The engine narrows exactly there (toRaw → index fractions → applyHwZones).
  const it = b.C.sanitize(d), raw = b.C.toRaw(it);
  samePlace(pointAtIndex(it.pts, raw.hwZones[0].s0), d.pts[5], 0.25, "toRaw s0");
  const v = b.D.preview(), mid = d.pts[7];
  let k = 0; for (let j = 0; j < v.tr.n; j++) if (Math.hypot(v.tr.px[j] - mid[0], v.tr.pz[j] - mid[1]) < Math.hypot(v.tr.px[k] - mid[0], v.tr.pz[k] - mid[1])) k = j;
  assert.ok(Math.abs(v.tr.hw[k] - hw) < 0.05, "built half-width " + v.tr.hw[k] + " under the span");
  // The engine only narrows (def.js applyHwZones keeps the smaller): the base width is the top.
  assert.equal(b.D.setSpanWidth(d0.baseHW + 1), true, "over the base clamps to it…");
  assert.deepEqual(plain(b.D.state().design.hwZones), [], "…which clears the zone");
  assert.equal(b.D.setSpanWidth(d0.baseHW), false, "nothing left to clear");
  assert.equal(b.D.setSpanWidth(5.5), true);
  assert.equal(b.D.setSpanWidth(5.5), false, "the same width again is no edit");
  assert.equal(b.D.setSpanWidth(2), true, "under the registry's 5 m floor clamps to it");
  d = b.D.state().design;
  assert.equal(d.hwZones.length, 1); assert.equal(d.hwZones[0].hw, 5);
  // Insert a point before the span (the canvas's onChange "insert"), then delete one after it.
  const P = d.pts, ins = P.slice(0, 2).concat([[(P[1][0] + P[2][0]) / 2, (P[1][1] + P[2][1]) / 2]], P.slice(2));
  b.hooks.onChange(ins, "insert");
  let e = b.D.state().design;
  assert.equal(e.pts.length, P.length + 1);
  samePlace(pointAt(e.pts, e.hwZones[0].s0), P[5], 1e-6, "insert before: s0 still on the same point"); samePlace(pointAt(e.pts, e.hwZones[0].s1), P[9], 1e-6, "…and s1");
  assert.equal(b.D.deletePoint(14), true);
  e = b.D.state().design;
  samePlace(pointAt(e.pts, e.hwZones[0].s0), P[5], 1e-6, "delete after: s0 still on the same point"); samePlace(pointAt(e.pts, e.hwZones[0].s1), P[9], 1e-6, "…and s1");
  // An overlapping span takes its own road; the zone keeps the rest (P[7] … P[9] stays 5.0).
  const zOld = plain(e.hwZones[0]);
  b.hooks.onPick(5, {}); b.hooks.onPick(8, { shiftKey: true });   // P[4] … P[7] after the insert
  assert.equal(b.D.setSpanWidth(6), true);
  e = b.D.state().design;
  const cE = cumOf(e.pts), fE = (i) => cE[i] / cE[e.pts.length];
  assert.deepEqual(plain(e.hwZones), [Object.assign({}, zOld, { s0: fE(8) }), { s0: fE(5), s1: fE(8), hw: 6, ease: 0.025 }],
    "the zone is trimmed to the road after the span; the span is one zone at the new width");
  // 24 is the registry's cap: a 25th refuses with the limit, a replacement still works.
  const N = e.pts.length, c = cumOf(e.pts), L = c[N];
  const many = [];
  for (let m = 0; m < 24; m++) { const a = c[20 + m] / L, q = (c[20 + m] + 4) / L; many.push({ s0: a, s1: q, hw: 6.5, ease: 0.025 }); }
  b.D.load(Object.assign({}, e, { hwZones: many }));
  b.hooks.onPick(2, {}); b.hooks.onPick(5, { shiftKey: true });
  assert.equal(b.D.setSpanWidth(6), false);
  assert.match(msgText(b), /24 width zones at most/);
  assert.equal(b.D.state().design.hwZones.length, 24);
  b.hooks.onPick(20, {}); b.hooks.onPick(22, { shiftKey: true });
  assert.equal(b.D.setSpanWidth(6), true, "over zones it replaces, the cap is not reached");
  assert.equal(b.D.state().design.hwZones.filter((q) => q.hw === 6).length, 1);
  assert.ok(b.D.state().design.hwZones.length <= 24);
});

// #7316: a zone wider than its turn (a corner reshaped shorter, or an imported
// wide zone) showed its angle on BANK °, yet FLAT kept it and a new angle
// stacked a second zone: the keep filter ignored the zone's own width.
test("BANK °: FLAT clears a zone wider than its turn, and a new angle replaces it", () => {
  const b = bootScreen();
  openGreen(b);
  const v0 = b.D.preview(), d0 = b.D.state().design;
  const c = b.ctx.TrackInsight.corners(v0.tr, d0.pts, null, v0.turns)[1], L = v0.tr.total;
  const off = c.lenM / 2 + 10, widthM = Math.round(2 * off + 40);
  assert.ok(widthM <= 600, "the wide zone fits the 600 m cap");
  b.D.load(Object.assign({}, d0, { bankZones: [{ frac: b.ctx.TrackZones.wrap01((c.sApex + off) / L), angleDeg: 8, widthM }] }));
  b.D.preview();
  turnsList(b).children[1].click();
  const pick = turnsList(b).parentNode.children.find((e) => e.getAttribute && e.getAttribute("role") === "group");
  assert.equal(rowOf(pick, "BANK °").children[2].textContent, "8°", "the stepper reads the wide zone as this turn's");
  assert.equal(b.D.setCornerBank(2, 0), true, "FLAT is an edit");
  assert.deepEqual(plain(b.D.state().design.bankZones), [], "FLAT removed the wide zone");
  b.D.undo();
  assert.equal(b.D.state().design.bankZones.length, 1);
  assert.equal(b.D.setCornerBank(2, 6), true);
  const z = b.D.state().design.bankZones;
  assert.equal(z.length, 1, "a new angle replaces the wide zone, not a second overlapping one");
  assert.equal(z[0].angleDeg, 6);
});

test("BANK °: the SELECTED TURN banks its apex — {frac, angleDeg, widthM: the corner's length}; over 5.7° is FIA amber; 0 flattens it; TURNS reads it back", () => {
  const b = bootScreen();
  openGreen(b);
  const list = turnsList(b), pick = list.parentNode.children.find((e) => e.getAttribute && e.getAttribute("role") === "group");
  assert.ok(pick, "a SELECTED TURN block inside TURNS");
  assert.equal(pick.hidden, true, "hidden until a turn is selected");
  const row = rowOf(pick, "BANK °"), val = row.children[2];
  b.D.setMode("elevation");
  list.children[1].click();
  assert.equal(b.D.state().mode, "elevation", "selecting a turn keeps the banking workspace");
  assert.equal(pick.hidden, false);
  assert.equal(pick.children[0].textContent, "SELECTED TURN · T2");
  assert.equal(val.textContent, "FLAT");
  const v0 = b.D.preview(), st = b.D.state();
  const c = b.ctx.TrackInsight.corners(v0.tr, st.design.pts, null, v0.turns)[1];
  assert.equal(c.bankDeg, 0); assert.equal(c.hwSpan, null);
  const u0 = st.undo;
  stepBy(row, 3);
  let d = b.D.state().design;
  assert.equal(d.bankZones.length, 1, "three presses, one zone");
  assert.deepEqual(plain(d.bankZones[0]), { frac: c.sApex / v0.tr.total, angleDeg: 6, widthM: Math.round(Math.min(600, Math.max(20, c.lenM))) });
  assert.equal(b.D.state().undo, u0 + 3);
  assert.deepEqual(plain(d.pts), st.design.pts, "no point moves");
  assert.equal(val.textContent, "6°");
  let v = b.D.preview();
  assert.ok(v.issues.some((i) => i.code === "fia-bank" && i.level === "amber"), "6° is over the FIA's 5.7°: " + v.issues.map((i) => i.code).join(","));
  assert.equal(v.red, 0);
  assert.match(turnsList(b).children[1].textContent, / · BANK 6°$/, "TURNS says so");
  assert.equal(b.ctx.TrackInsight.corners(v.tr, d.pts, null, v.turns)[1].bankDeg, 6);
  assert.equal(pick.hidden, false, "still selected after the preview");
  stepBy(row, -1);
  v = b.D.preview();
  assert.equal(b.D.state().design.bankZones[0].angleDeg, 4);
  assert.ok(!v.issues.some((i) => i.code === "fia-bank"), "4° is within Grade 1");
  stepBy(row, -5);
  assert.equal(val.textContent, "-6°");
  assert.equal(b.D.state().design.bankZones[0].angleDeg, -6);
  stepBy(row, 3);
  assert.deepEqual(plain(b.D.state().design.bankZones), [], "zero removes the bank");
  assert.equal(val.textContent, "FLAT");
  assert.equal(b.D.setCornerBank(2, 99), true, "by number; clamps to 30");
  assert.equal(b.D.state().design.bankZones[0].angleDeg, 30);
  assert.equal(b.D.setCornerBank(2, 30), false, "the same again is no edit");
  assert.equal(b.D.setCornerBank(2, 0), true);
  assert.equal(b.D.setCornerBank(99, 6), false, "no such turn");
  // SPAN WIDTH on the selected turn shows on its row too.
  turnsList(b).children[1].click();
  assert.equal(b.D.setSpanWidth(6), true);
  b.D.preview();
  assert.match(turnsList(b).children[1].textContent, / · 12 m WIDE$/);
  // Another selection hides the block.
  b.D.setTool("select");
  b.D.undo();
  assert.equal(pick.hidden, true, "UNDO clears the selection");
});

// ── the elevation strip (per-node heights) ─────────────────────────────────
test("elevation: presets + node height undo/redo; strip selects a point; Escape lets go first", () => {
  const b = bootScreen();
  const win = [];
  b.ctx.addEventListener = (type, fn, cap) => win.push({ type, fn, cap });
  b.ctx.TopModal = { claimEscape: (fn) => win.push({ type: "keydown", fn, cap: true, claim: true }) };
  const kinds = [];
  const dbg = b.ctx.Log.debug;
  b.ctx.Log.debug = (ns, msg) => { const m = /designer edit: (\S+)/.exec(String(msg)); if (m) kinds.push(m[1]); };
  try {
    openGreen(b);
    b.D.setMode("elevation");
    const strip = b.root.querySelector('canvas[data-role="profile"]'), stage = b.root.querySelector(".td-stage");
    assert.ok(strip, "the strip is built");
    assert.ok(stage.contains(strip), "strip under the stage");
    assert.equal(strip.tabIndex, 0);
    const presets = chipsIn(panes(b)[0], "ROLLING")[0].parentNode;
    assert.deepEqual([...presets.children].map((c) => c.textContent), ["FLAT", "ROLLING", "HILLY"]);
    const u0 = b.D.state().undo;
    chipsIn(panes(b)[0], "ROLLING")[0].click();
    assert.equal(kinds.at(-1), "elev:rolling");
    let st = b.D.state();
    assert.equal(st.undo, u0 + 1);
    assert.equal(st.design.heights.length, st.design.pts.length);
    assert.ok(st.design.heights.some((h) => h !== 0), "rolling moves nodes");
    assert.deepEqual(st.design.elevations, [], "presets clear legacy cosine hills");
    // Node stepper + strip keys.
    b.D.setMode("elevation");
    const pick = Math.floor(st.design.pts.length / 2);
    b.root.querySelector("canvas").focus(); // main
    // Select via API path used by the strip.
    b.D.setNodeHeight(pick, 5);
    assert.equal(kinds.at(-1), "elev:node");
    assert.equal(b.D.state().design.heights[pick], 5);
    strip.focus();
    // Escape with a strip selection lets go first.
    const back = win.filter((l) => l.cap && l.type === "keydown");
    // Select a point on the strip via DesignerProfile API through the screen's sync.
    b.D.state(); // ensure
    const esc = { type: "keydown", key: "Escape", defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; } };
    // Force a strip selection by dispatching after mode elev + selecting via canvas pick is heavy; call profileBack path by selecting through setNodeHeight which selects.
    // Profile select via evaluating: the strip's select is internal; Escape with no selection should not claim.
    for (const l of back) l.fn(esc);
    const arranger = b.dom.document.body.appendChild(b.dom.makeElement("dialog", "screen-arranger"));
    const filesMenu = walk(b.root).find((el) => el.dataset.role === "file-menu");
    filesMenu.open = true;
    const layoutEscape = {type:"keydown", key:"Escape", target:arranger, preventDefault(){this.defaultPrevented=true;}, stopPropagation(){}};
    for (const listener of back) listener.fn(layoutEscape);
    assert.equal(filesMenu.open, true, "Escape in the layout editor leaves the browsed disclosure open");
    assert.equal(layoutEscape.defaultPrevented, undefined);
    const layoutUndo = {type:"keydown", key:"z", ctrlKey:true, target:arranger, preventDefault(){this.defaultPrevented=true;}};
    for (const listener of back) listener.fn(layoutUndo);
    assert.equal(layoutUndo.defaultPrevented, undefined, "the layout editor owns its undo shortcut");
    assert.equal(b.D.state().design.heights[pick], 5, "layout undo leaves the design intact");
    // Undo / redo the height edit.
    assert.equal(b.D.undo(), true);
    assert.notEqual(b.D.state().design.heights[pick], 5);
    assert.equal(b.D.redo(), true);
    assert.equal(b.D.state().design.heights[pick], 5);
    // Flat clears.
    chipsIn(panes(b)[0], "FLAT")[0].click();
    assert.ok(b.D.state().design.heights.every((h) => h === 0));
    // Old save without heights loads flat.
    const bare = Object.assign({}, st.design); delete bare.heights;
    b.D.load(bare);
    assert.ok(b.D.state().design.heights.every((h) => h === 0), "missing heights → flat");
    assert.equal(b.D.state().design.heights.length, b.D.state().design.pts.length);
  } finally { b.ctx.Log.debug = dbg; }
});

test("DESIGNED RANDOMISE: FAST fills four cards (busy while it runs), USE loads one in one UNDO, MORE LIKE THIS replaces them", async () => {
  const b = bootScreen();
  openGreen(b);
  const design = panes(b)[0], fast = chipsIn(design, "FAST")[0], row = fast.parentNode;
  assert.deepEqual(row.children.map((c) => c.textContent), ["FAST", "TECHNICAL", "MIXED"]);
  assert.ok(row.children.every((c) => c.getAttribute("aria-pressed") === "false"));
  const grid = walk(design).filter((e) => e.classList.contains("td-grid"))[1];
  assert.equal(grid.hidden, true, "no cards before a style is pressed");
  assert.equal(row.parentNode, grid.parentNode, "the style row and the cards share 4 DETAILS");
  // The run: busy at once (the frame paints), the cards after the timer slices.
  const run = b.D.designed("FAST", 21);
  assert.equal(grid.getAttribute("aria-busy"), "true", "aria-busy while designing");
  assert.ok(row.children.every((c) => c.disabled), "style chips disabled while designing");
  assert.equal(msgText(b), "Designing 16 circuits…");
  assert.equal(fast.getAttribute("aria-pressed"), "true");
  assert.equal(chipsIn(design, "TECHNICAL")[0].getAttribute("aria-pressed"), "false");
  assert.equal(await run, true);
  assert.equal(grid.hasAttribute("aria-busy"), false, "aria-busy cleared");
  assert.ok(row.children.every((c) => !c.disabled));
  assert.equal(grid.hidden, false);
  assert.equal(grid.children.length, 4, "four cards");
  const st = b.D.state();
  assert.equal(st.candidates.length, 4);
  for (let i = 1; i < 4; i++) assert.ok(st.candidates[i - 1].score >= st.candidates[i].score, "best first");
  for (const card of grid.children) {
    assert.ok(card.classList.contains("td-card"));
    assert.equal(card.children[0].tagName, "CANVAS"); assert.equal(card.children[0].getAttribute("aria-hidden"), "true");
    assert.match(card.children[1].textContent, /^\d+\.\d km · \d+ corners · \d+ passing$/);
    assert.deepEqual(chipsIn(card).map((c) => c.textContent), ["USE", "MORE LIKE THIS"]);
  }
  assert.match(msgText(b), /^FAST: the best 4 of 16/);
  // Deterministic per seed.
  await b.D.designed("FAST", 21);
  assert.deepEqual(plain(b.D.state().candidates), plain(st.candidates));
  // USE: the card's loop, one UNDO entry, a new circuit.
  const u0 = b.D.state().undo, d0 = plain(b.D.state().design.pts);
  chipsIn(grid.children[1], "USE")[0].click();
  let now = b.D.state();
  assert.equal(now.undo, u0 + 1, "one UNDO entry");
  assert.equal(now.design.seed, st.candidates[1].seed);
  assert.equal(now.design.originId, undefined, "SAVE adds a new circuit");
  assert.equal(b.D.preview().ok, true, "the card is green");
  assert.equal(b.D.undo(), true);
  assert.deepEqual(plain(b.D.state().design.pts), d0, "UNDO brings the design back");
  // MORE LIKE THIS: variants of card 1 replace the cards.
  const more = b.D.moreLikeThis(0);
  assert.equal(grid.getAttribute("aria-busy"), "true");
  assert.equal(await more, true);
  assert.equal(grid.hasAttribute("aria-busy"), false);
  const after = b.D.state().candidates;
  assert.ok(after.length >= 2 && after.length <= 4 && grid.children.length === after.length, after.length + " variants");
  assert.ok(after.every((c) => !st.candidates.some((o) => o.seed === c.seed)), "new seeds: the cards were replaced");
  assert.match(msgText(b), /circuits like design 1/);
  assert.equal(b.D.useCandidate(0), true);
  assert.equal(b.D.preview().ok, true, "a variant is green");
  assert.equal(b.D.useCandidate(9), false, "no such card");
});

// ── Round 3 PR E: the share card and TEST HERE ─────────────────────────────
/** A 2D context that records the text it draws (and measures 6.6 px a glyph). */
function recordingCanvas(b, texts, canvases) {
  const mk = b.dom.document.createElement;
  b.dom.document.createElement = (tag) => {
    const el = mk(tag);
    if (String(tag).toLowerCase() === "canvas") {
      canvases.push(el);
      el.getContext = () => new Proxy({}, { get: (t, k) => (k === "fillText" ? (s) => texts.push(String(s)) : k === "measureText" ? (s) => ({ width: String(s).length * 6.6 }) : () => {}), set: () => true });
      el.toBlob = (cb, type) => cb(new Blob(["\x89PNG"], { type }));
    }
    return el;
  };
}
const SHORT_LOOP = () => { const pts = []; for (let i = 0; i < 36; i++) { const t = i / 36 * Math.PI * 2; pts.push([Math.round(300 * Math.cos(t) * 4) / 4, Math.round(200 * Math.sin(t) * 4) / 4]); } return pts; };

test("CARD: a share link too long for the card is not cut mid-code; the card points at SHARE instead", async () => {
  const b = bootScreen();
  const texts = [], canvases = [];
  openGreen(b, 11);
  recordingCanvas(b, texts, canvases);
  b.ctx.File = File;
  b.ctx.navigator = { canShare: () => true, share: async () => {} };
  await b.D.shareCard();
  const code = b.D.state().lastCode;
  assert.ok(b.CD.shareUrl(code).length > 400, "a real code is far longer than the card's link column");
  const lines = texts.slice(texts.indexOf("APEX 26 · TRACK DESIGNER") + 1);
  assert.equal(lines.some((t) => t.length > 6 && code.includes(t.replace(/…$/, ""))), false, "no fragment of the code on the card: " + lines.join(" | "));
  assert.ok(lines.includes("#track=…") && lines.includes("full link: SHARE"), lines.join(" | "));
});

test("CARD: a 640×360 PNG to the share sheet when canShare({files}) allows, else NativeDownload, else <a download>; a dismissed sheet is silent; red refuses", async () => {
  const b = bootScreen();
  const texts = [], canvases = [], shared = [], native = [], anchors = [];
  openGreen(b);
  recordingCanvas(b, texts, canvases);
  b.ctx.File = File;
  let canShare = true, shareErr = null;
  b.ctx.navigator = { canShare: (d) => canShare && Array.isArray(d.files) && d.files.every((f) => f instanceof File), share: async (d) => { if (shareErr) throw shareErr; shared.push(d); } };
  const foot = b.root.querySelector(".td-foot");
  assert.deepEqual(chipsIn(foot).filter((c) => !c.hidden).map((c) => c.textContent).slice(3, 6), ["SHARE", "CARD", "EXPORT"], "CARD sits after SHARE in the foot");
  assert.equal(await b.D.shareCard(), true);
  const c = canvases[canvases.length - 1];
  assert.deepEqual([c.width, c.height], [640, 360], "an offscreen 640×360 card");
  const url = b.CD.shareUrl(b.D.state().lastCode), name = b.D.state().design.name;
  assert.equal(shared.length, 1);
  const f = shared[0].files[0];
  assert.match(f.name, /^apex26-track-[a-z0-9-]+-card\.png$/);
  assert.equal(f.type, "image/png");
  assert.deepEqual([shared[0].title, shared[0].text], [name, url], "the full link always rides the share text");
  assert.ok(texts.includes(name) && texts.includes("APEX 26 · TRACK DESIGNER"), "name and mark drawn: " + texts.join(" | "));
  assert.ok(texts.some((t) => /km · \d+ corners · est lap \d+:\d\d\.\d$/.test(t)), "the facts line");
  const urlLines = texts.filter((t) => /#track=|^https?:|^\.\.\.|…|^[A-Za-z0-9._~%-]+$/.test(t) && t !== name);
  assert.ok(urlLines.length >= 1 && urlLines.length <= 3, "the link in at most three lines: " + urlLines.join(" | "));
  // apex8: greedy wrapChars split "…#track=" into "…#trac" / "k=…" — never break inside #track=
  assert.equal(urlLines.some((t) => /#trac$/i.test(t) || /^k=/i.test(t)), false, "no mid-word #track wrap: " + urlLines.join(" | "));
  assert.ok(urlLines.some((t) => /#track=/.test(t) || t === "#track="), "#track= token stays whole: " + urlLines.join(" | "));
  assert.equal(msgText(b), "Card shared");
  // No file sharing here: the native bridge where the shell has one…
  canShare = false;
  b.ctx.NativeDownload = { viable: () => true, saveBlob: async (blob, n) => { native.push([blob.type, n]); } };
  assert.equal(await b.D.shareCard(), true);
  assert.deepEqual(native, [["image/png", f.name]]);
  assert.equal(msgText(b), "Card saved as " + f.name);
  // …else an <a download>; a sheet that refuses for any other reason falls back the same way.
  delete b.ctx.NativeDownload; seedNativeDownload(b.ctx);
  b.ctx.URL = { createObjectURL: () => "blob:card", revokeObjectURL: () => {} };
  const mk = b.dom.document.createElement;
  b.dom.document.createElement = (tag) => { const el = mk(tag); if (String(tag).toLowerCase() === "a") el.click = () => anchors.push([el.href, el.download]); return el; };
  canShare = true; shareErr = Object.assign(new Error("no activation"), { name: "NotAllowedError" });
  assert.equal(await b.D.shareCard(), true);
  assert.deepEqual(anchors, [["blob:card", f.name]]);
  // A dismissed sheet is the player's answer: nothing saved, nothing said.
  shareErr = Object.assign(new Error("dismissed"), { name: "AbortError" });
  b.D.load(Object.assign({}, b.D.state().design));   // a fresh status line
  const before = msgText(b);
  assert.equal(await b.D.shareCard(), false);
  assert.equal(anchors.length, 1); assert.equal(native.length, 1);
  assert.equal(msgText(b), before);
  // Gated like SHARE: a red design draws nothing.
  const n0 = canvases.length;
  b.D.load(Object.assign({}, b.D.state().design, { pts: SHORT_LOOP() }));
  assert.equal(b.D.preview().ok, false);
  assert.equal(await b.D.shareCard(), false);
  assert.equal(canvases.length, n0);
  assert.match(msgText(b), /Fix the red issues before sharing/);
});

test("EXPORT refuses a RED design (same gate as SHARE / CARD — no invalid file leaves the machine)", async () => {
  const b = bootScreen();
  openGreen(b);
  assert.ok(await b.D.exportEnvelope(), "a green design still exports");
  b.D.load(Object.assign({}, b.D.state().design, { pts: SHORT_LOOP() }));
  assert.equal(b.D.preview().ok, false);
  assert.equal(await b.D.exportEnvelope(), null);
  assert.equal(/Fix the red issues before exporting/.test(msgText(b)), true);
  assert.equal(await b.D.exportFile(), false);
  assert.equal(await b.D.share(), null, "SHARE stays gated");
});

test("CARD re-entry: a second shareCard while the first is mid-share is refused (no double download)", async () => {
  const b = bootScreen();
  openGreen(b);
  recordingCanvas(b, [], []);
  // Slow the card render past the old 40-tick poll (#2123): the wait must be on nav.share's signal, not on a tick count.
  const mkSlow = b.dom.document.createElement;
  b.dom.document.createElement = (tag) => {
    const el = mkSlow(tag);
    if (String(tag).toLowerCase() === "canvas") { const toBlob = el.toBlob; el.toBlob = (cb, type) => setTimeout(() => toBlob(cb, type), 150); }
    return el;
  };
  b.ctx.File = File;
  let release = null, entered = null;
  const shareEntered = new Promise((resolve) => { entered = resolve; });
  b.ctx.navigator = {
    canShare: (d) => Array.isArray(d.files) && d.files.every((f) => f instanceof File),
    share: () => new Promise((resolve) => { release = resolve; entered(); }),
  };
  const first = b.D.shareCard();
  // cardCanvas is async: wait on nav.share's own signal (cardBusy held), not a tick count (#2123: 40 ticks ran out under load).
  await shareEntered;
  assert.equal(typeof release, "function", "first call entered nav.share");
  assert.equal(await b.D.shareCard(), false, "re-entry refused while busy");
  release();
  assert.equal(await first, true);
  assert.equal(msgText(b), "Card shared");
});

test("TEST HERE: saves, arms the return, starts a TIME TRIAL on the circuit, drops the car at rest on the selected point and goes green; a failed start comes back with the reason", async () => {
  const b = bootScreen();
  let hooks = null;
  const real = b.DC;
  b.ctx.DesignerCanvas = { create: (c, h) => { hooks = h; return real.create(c, h); }, COL: real.COL };
  openGreen(b);
  const d = b.D.state().design, tr = b.V.check(d).tr;   // the engine build the race drives
  const calls = [];
  const grid = { s: tr.total - 14, _prevS: tr.total - 14, prog: -14, x: -3, xVis: -3, px: 1, pz: 2, head: 0, speed: 4, vLat: 2, yawRateCur: 1, yawVis: 0.2, steerVis: 0.1, rescueT: 3, wallT: 1, wasOnWall: true, wrongT: 2, wrongWay: true, offT: 1 };
  Object.assign(b.G, {
    state: "menu", player: null, track: null, timeTrial: false, seasonMode: true,
    startRace: async () => { calls.push(["startRace", b.G.trackIdx, b.G.timeTrial, b.G.seasonMode, b.D.isOpen()]); b.G.state = "count"; b.G.track = tr; b.G.player = Object.assign({}, grid); },
    // The pre-race screen every solo start plays (card, flyby): it runs the start itself, later.
    raceIntro: (go) => { calls.push(["raceIntro"]); Promise.resolve().then(go); },
    goRolling: () => { calls.push(["goRolling"]); if (b.G.state !== "count") return false; b.G.state = "race"; return true; },
    snapGameCam: () => calls.push(["snap"]), refreshHud: () => calls.push(["hud"]),
    quitToMenu: () => { calls.push(["quit"]); b.G.state = "menu"; b.C.consumeTrackHash(); },
  });
  b.ctx.ApexRoster = { LAZY_EDITOR: ["js/editor/designer.js"], LAZY_EDITOR_EDGES: [] };
  b.C.create(b.G, { load: async () => true });
  // The chip: last in the 4 DETAILS actions row and in the press-and-hold row; off until a point is selected.
  const chip = chipsIn(b.root.querySelector(".td-rail"), "TEST HERE")[0];
  assert.equal(chip.parentNode.children[chip.parentNode.children.length - 1], chip, "appended to the actions row");
  assert.ok(b.root.querySelector('.td-chips[data-role="toolbar"]'), "FIT VIEW lives on the stage toolbar");
  assert.ok(chipsIn(b.root.querySelector(".td-stage"), "FIT VIEW").length === 1);
  const ctxRow = b.root.querySelector(".td-ctx");
  assert.equal(ctxRow.children[ctxRow.children.length - 1].textContent, "TEST HERE", "…and to the press-and-hold row");
  assert.equal(chip.getAttribute("aria-disabled"), "true");
  assert.equal(await b.D.testHere(), false, "no point, no drive");
  assert.match(msgText(b), /Select a point/);
  assert.equal(calls.length, 0);
  hooks.onPick(12, { shiftKey: false });
  assert.equal(chip.getAttribute("aria-disabled"), "false");
  assert.equal(await b.D.testHere(), true);
  const id = b.D.state().library[0];
  assert.ok(id && b.D.state().design.originId === id, "saved first");
  assert.deepEqual(plain(calls), [["raceIntro"], ["startRace", b.Tracks.LIST.findIndex((t) => t.id === id), true, false, false], ["snap"], ["hud"], ["goRolling"]], "trackIdx + time trial + gp flow, closed, the pre-race screen, then the drop and the green");
  assert.equal(b.G.state, "race");
  // Within 20 m of the control's built s (the nearest node of the same engine build).
  const p0 = d.pts[12];
  let k = 0; for (let j = 0, best = Infinity; j < tr.n; j++) { const q = (tr.px[j] - p0[0]) ** 2 + (tr.pz[j] - p0[1]) ** 2; if (q < best) { best = q; k = j; } }
  const sExp = k * tr.total / tr.n, p = b.G.player;
  const ds = Math.abs(p.s - sExp), wrapD = Math.min(ds, tr.total - ds);
  assert.ok(wrapD <= 20, "placed at s " + p.s + " vs " + sExp);
  const smp = { p: [0, 0, 0], t: [0, 0, 0], r: [0, 0, 0] };
  b.Tracks.sample(tr, p.s, smp);
  assert.deepEqual([p.px, p.pz, p.head], [smp.p[0], smp.p[2], Math.atan2(smp.t[0], smp.t[2])], "world pose from the track sample");
  assert.equal(p.prog, p.s - tr.total, "an out-lap: the first crossing starts the timed lap");
  assert.equal(p._prevS, p.s);
  assert.deepEqual([p.x, p.xVis, p.speed, p.vLat, p.yawRateCur, p.yawVis, p.steerVis, p.rescueT, p.wallT, p.wasOnWall, p.wrongT, p.wrongWay, p.offT], [0, 0, 0, 0, 0, 0, 0, 0, 0, false, 0, false, 0], "at rest, every transient cleared");
  assert.deepEqual([p.rPrevPx, p.rPrevPz, p.rPrevS, p.rPrevX, p.rPrevHead, p.rPrevYawVis], [p.px, p.pz, p.s, 0, p.head, 0], "render anchors seeded");
  // TRY AGAIN / the pause RESTART re-enter startRace: while the return is armed the new countdown goes back onto the test point.
  const sTest = p.s;
  Object.assign(b.G.player, { s: tr.total - 14, _prevS: tr.total - 14, prog: -14, speed: 55 }); b.G.state = "count"; calls.length = 0;
  b.C.afterStart();
  assert.deepEqual(plain(calls), [["snap"], ["hud"], ["goRolling"]], "a restart drops the car on the point again and goes green");
  assert.equal(b.G.state, "race");
  assert.equal(b.G.player.s, sTest, "…the same point, not the grid line");
  assert.equal(b.G.player.speed, 0);
  calls.length = 0; b.C.afterStart();
  assert.equal(calls.length, 0, "a race already rolling is left alone");
  // Lights can finish during startRace's awaits so afterStart sees "race" with
  // the car still on the grid — still drop onto the armed point (selected-4).
  Object.assign(b.G.player, { s: tr.total - 14, _prevS: tr.total - 14, prog: -14, speed: 55 });
  b.G.state = "race"; calls.length = 0;
  b.C.afterStart();
  assert.deepEqual(plain(calls), [["snap"], ["hud"]], "late afterStart relocates without a second goRolling");
  assert.equal(b.G.state, "race");
  assert.equal(b.G.player.s, sTest, "…onto the armed point, not the grid");
  assert.equal(b.G.player.speed, 0);
  assert.match(gameSource(), /request\.outcome\.then\(\(r\) => \{ if \(r\.kind === "committed" && sessionEntry\.owns\(r\)\) CustomTracks\.afterStart\(\); \}/,
    "game.js starts the custom-track handoff only for its owning committed session");
  // The way back: armed, so quitting reopens the designer on the same point.
  b.D.load(Object.assign({}, b.D.state().design), "library", id);   // as if something reset the selection
  b.D.close();
  b.ctx.UiLayers = { inRace: () => true };
  assert.equal(await b.C.consumeTrackHash(), null, "mid-race it waits");
  assert.equal(b.D.isOpen(), false);
  b.ctx.UiLayers = { inRace: () => false };
  assert.equal(await b.C.consumeTrackHash(), true);
  assert.equal(b.D.isOpen(), true);
  assert.equal(b.D.state().sel, 12, "the selected point is back");
  b.G.state = "count"; calls.length = 0; b.C.afterStart();
  assert.equal(calls.length, 0, "the return was taken: a later start is an ordinary one");
  assert.equal(msgText(b), "Back from the test drive");
  // A headless or hidden page has no frames for the card: the quick path, as raceIntro's other callers take.
  calls.length = 0; b.G.headlessMode = true; b.G.state = "menu";
  hooks.onPick(12, { shiftKey: false });
  assert.equal(await b.D.testHere(), true);
  assert.deepEqual(plain(calls.map((c) => c[0])), ["startRace", "snap", "hud", "goRolling"], "headless: straight to the start, no pre-race screen");
  b.G.headlessMode = false;
  assert.equal(await b.C.consumeTrackHash(), true, "back on the designer for the next scenario");
  // A raceIntro that throws before the card: the start still happens (the title is already hidden).
  calls.length = 0; b.G.state = "menu";
  const intro = b.G.raceIntro; b.G.raceIntro = () => { calls.push(["raceIntro"]); throw new Error("no card"); };
  hooks.onPick(12, { shiftKey: false });
  assert.equal(await b.D.testHere(), true);
  assert.deepEqual(plain(calls.map((c) => c[0])), ["raceIntro", "startRace", "snap", "hud", "goRolling"]);
  b.G.raceIntro = intro;
  assert.equal(await b.C.consumeTrackHash(), true);
  // A start that never reaches the lights: out through quitToMenu, back with the reason.
  calls.length = 0;
  b.G.startRace = async () => { calls.push(["startRace"]); };
  b.G.state = "results";
  hooks.onPick(12, { shiftKey: false });
  assert.equal(await b.D.testHere(), false);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(plain(calls), [["raceIntro"], ["startRace"], ["quit"]], "never a frozen race");
  assert.equal(b.D.isOpen(), true);
  assert.match(msgText(b), /could not start/);
  // Hunt #5743 D3: TEST HERE on another point while a range is selected drops the
  // range — the way back must not restore "point 10 → old span end 6".
  b.D.selectRange(2, 6);
  assert.deepEqual([b.D.state().sel, b.D.state().span], [2, 6]);
  calls.length = 0; b.G.state = "results";
  assert.equal(await b.D.testHere(10), false);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(b.D.isOpen(), true);
  assert.deepEqual([b.D.state().sel, b.D.state().span], [10, -1], "the point driven from, no stale span");
  // A red design is refused before anything moves.
  calls.length = 0;
  b.D.load(Object.assign({}, b.D.state().design, { pts: SHORT_LOOP() }));
  hooks.onPick(3, { shiftKey: false });
  assert.equal(await b.D.testHere(), false);
  assert.equal(calls.length, 0);
  assert.match(msgText(b), /Fix the red issues before racing/);
});

/** The real RaceSettings behind G.resetRaceDraft. game.js's free-play restore is stood in here (the stored circuit
 *  and seat); race-settings-vm.test.mjs drives the shipped one in the live game. */
function wireStaging(b) {
  const { G, ctx } = b, store = ctx.GameStore.store;
  Object.assign(G, { $: () => null, store, GAME_LAPS: 3, TT_LAPS: 4, scheduleFlybyTrack() {}, buildSelect() {}, els: {} });
  vm.runInContext(read("js/race/race-settings.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/race/race-settings.js") });
  const rs = ctx.RaceSettings.create(G, { Tracks: b.Tracks, SeasonCal: { formatLaps: (n) => n } });
  const restore = () => { G.trackIdx = store.get("track", 0); G.teamIdx = store.get("team", 2); G.driverIdx = store.get("driver", 0); };
  G.resetRaceDraft = (stage) => rs.resetDraft(stage && restore);
}

test("TEST HERE drives a plain TIME TRIAL, not the last session's weather, hour, laps, Daily or career seat (#14741)", async () => {
  const b = bootScreen({ team: 3, driver: 1, trackId: "monza" });
  openGreen(b);
  wireStaging(b);
  let live = true, stops = 0, drove = null;
  Object.defineProperties(b.G, {   // game.js's façade: both booleans are views of flow / session
    seasonMode: { get: () => b.G.flow === "season", set: (v) => { b.G.flow = v ? "season" : "gp"; } },
    timeTrial: { get: () => b.G.session === "tt", set: (v) => { b.G.session = v ? "tt" : "race"; } },
  });
  const pick = (o, ...ks) => Object.fromEntries(ks.map((k) => [k, o[k]]));
  Object.assign(b.G, {
    state: "menu", player: null, track: null, flow: "career", session: "race", headlessMode: true,
    raceWeather: "rain", raceTimeOfDay: "night", raceLaps: 20, raceChangeable: true, wxArcPlan: { to: "dry", dur: 60 }, teamIdx: 0, driverIdx: 0,
    daily: { isActive: () => live, current: () => (live ? { day: "d", laps: 2, weather: "fog", tod: "dusk" } : null), stop() { live = false; stops++; b.G.raceLaps = 20; } },   // stop() restores the laps from before the Daily
    startRace: async () => { drove = pick(b.G, "raceWeather", "raceTimeOfDay", "raceLaps", "raceChangeable", "wxArcPlan", "teamIdx", "driverIdx", "timeTrial", "seasonMode", "trackIdx"); b.G.state = "race"; },
    quitToMenu() {},
  });
  b.ctx.ApexRoster = { LAZY_EDITOR: ["js/editor/designer.js"], LAZY_EDITOR_EDGES: [] };
  b.C.create(b.G, { load: async () => true });
  assert.equal(b.D.setLook("time", "night"), true, "a night look picked in the designer");
  assert.equal(await b.D.testHere(9), true);
  const id = b.D.state().library[0];
  assert.deepEqual(plain(drove), { raceWeather: "dry", raceTimeOfDay: "default", raceLaps: 4, raceChangeable: false, wxArcPlan: null,
    teamIdx: 3, driverIdx: 1, timeTrial: true, seasonMode: false, trackIdx: b.Tracks.LIST.findIndex((t) => t.id === id) });
  assert.equal(stops, 1, "a Daily left selected must not record this drive");
  // "default" leaves the hour to the circuit's own def, so the look decides it.
  assert.equal(b.Tracks.LIST[drove.trackIdx].night, true, "the night look still drives at night");
  b.G.state = "menu";
  b.ctx.UiLayers = { inRace: () => false };
  assert.equal(await b.C.consumeTrackHash(), true);
  assert.deepEqual([b.D.isOpen(), b.D.state().sel], [true, 9], "back on the same point");
});

test("consumeTrackHash: an armed return reopens with sel/span (only for the same design), defers mid-race keeping it, and is taken once", async () => {
  const b = bootScreen();
  openGreen(b);
  const r = b.D.save();
  assert.equal(r.ok, true);
  b.ctx.ApexRoster = { LAZY_EDITOR: ["js/editor/designer.js"], LAZY_EDITOR_EDGES: [] };
  b.C.create(b.G, { load: async () => true });
  b.D.close();
  assert.equal(await b.C.consumeTrackHash(), false, "nothing armed, no link: a no-op");
  b.C.armReturn({ id: r.id, sel: 5, span: 9, s: 100 });
  b.ctx.UiLayers = { inRace: () => true };
  assert.equal(await b.C.consumeTrackHash(), null);
  assert.equal(await b.C.consumeTrackHash(), null, "still armed while racing");
  assert.equal(b.D.isOpen(), false);
  b.ctx.UiLayers = { inRace: () => false };
  assert.equal(await b.C.consumeTrackHash(), true);
  assert.equal(b.D.isOpen(), true);
  assert.deepEqual([b.D.state().sel, b.D.state().span], [5, 9]);
  assert.equal(msgText(b), "Back from the test drive");
  b.D.close();
  assert.equal(await b.C.consumeTrackHash(), false, "taken once: the second call is a no-op");
  assert.equal(b.D.isOpen(), false);
  // Another design on the screen since: it opens, but nothing is restored onto it.
  b.D.open(); b.D.randomise(99); b.D.preview(); b.D.close();
  b.C.armReturn({ id: r.id, sel: 7, span: -1, s: 0 });
  assert.equal(await b.C.consumeTrackHash(), true);
  assert.equal(b.D.isOpen(), true);
  assert.equal(b.D.state().sel, -1);
  assert.notEqual(msgText(b), "Back from the test drive");
  assert.equal(b.data.customTrackReturn, undefined, "memory only — nothing stored");
  assert.ok(!Object.keys(b.data).some((k) => /return/i.test(k)), "no stored return key");
});

test("3 LOOK: a chip per theme (thirty), dual-colour swatches, the theme's blurb, and TIME OF DAY / TREES / CROWD rows that set design.look in one UNDO each", () => {
  const b = bootScreen();
  openGreen(b);
  b.D.setMode("scenery");
  const T = b.ctx.TrackThemes;
  // Share-code indexes ORDER: first twenty stay put; slice I only appends.
  const LEGACY_20 = ["parkland", "alpine", "oasis", "desertnight", "harbour", "marina", "tilke", "autumn",
    "tuscany", "coast", "savanna", "ardennes", "airfield", "canyon", "winter", "twilight",
    "jungle", "lakeside", "moorland", "metropolis"];
  const SLICE_I = ["shipyard", "saltflat", "vineyard", "stadium", "island"];
  assert.equal(T.ORDER.length, 30);
  // Spread out of the editor VM realm — deepEqual rejects cross-realm arrays.
  assert.deepEqual([...T.ORDER.slice(0, 20)], LEGACY_20, "legacy ORDER ids never reorder");
  assert.deepEqual([...T.ORDER.slice(20, 25)], SLICE_I, "slice I appends shipyard…island");
  assert.deepEqual([...T.ORDER.slice(25, 27)], ["blossom", "volcanic"], "new worlds append without shifting old share codes");
  assert.equal(typeof T.swatchCss, "function", "swatchCss helper for LOOK tiles");
  // Every preset keeps a two-colour swatch pair; ORDER must not reorder.
  for (const id of T.ORDER) {
    const p = T.PRESETS[id];
    assert.ok(p && T.DRESS[id], id + " has PRESET + DRESS");
    assert.ok(Array.isArray(p.swatch) && p.swatch.length === 2, id + " has a swatch pair");
    assert.match(p.swatch[0], /^#[0-9a-fA-F]{6}$/, id + " swatch[0] hex");
    assert.match(p.swatch[1], /^#[0-9a-fA-F]{6}$/, id + " swatch[1] hex");
    assert.equal(T.swatchCss(id), "linear-gradient(135deg," + p.swatch[0] + " 50%," + p.swatch[1] + " 50%)");
  }
  for (const id of SLICE_I) {
    assert.equal(T.swatchCss(id), "linear-gradient(135deg," + T.PRESETS[id].swatch[0] + " 50%," + T.PRESETS[id].swatch[1] + " 50%)",
      id + " swatchCss matches its pair");
  }
  const themeChips = walk(b.root).filter((e) => e.dataset && e.dataset.theme);
  assert.deepEqual(themeChips.map((e) => e.dataset.theme), [...T.ORDER], "one chip per preset, in share-code order");
  for (const chip of themeChips) {
    const p = T.get(chip.dataset.theme);
    assert.equal(chip.getAttribute("aria-label"), p.label || chip.dataset.theme);
    const sw = chip.children.find((c) => c.classList && c.classList.contains("swatch"));
    assert.ok(sw, chip.dataset.theme + " has a swatch");
    assert.equal(sw.getAttribute("aria-hidden"), "true");
    assert.equal(sw.style.background, T.swatchCss(chip.dataset.theme), chip.dataset.theme + " paints its swatch pair");
    const lab = chip.children.find((c) => c.dataset && c.dataset.role === "theme-label");
    assert.ok(lab && lab.textContent === (p.label || chip.dataset.theme.toUpperCase()), chip.dataset.theme + " keeps a visible label");
  }
  const blurb = walk(b.root).find((e) => e.dataset && e.dataset.role === "theme-blurb");
  assert.ok(blurb, "the active theme's blurb is shown");
  assert.equal(blurb.textContent, T.get(b.D.state().design.theme).blurb);
  assert.equal(b.D.setTheme("winter"), true);
  assert.equal(blurb.textContent, T.PRESETS.winter.blurb, "…and follows the theme");
  const look = (key, v) => walk(b.root).find((e) => e.dataset && e.dataset.look === key + ":" + v);
  for (const key of ["time", "trees", "crowd"]) for (const v of T.LOOK[key]) assert.ok(look(key, v), key + ":" + v + " chip");
  assert.equal(b.D.state().design.look, undefined, "a new design stores no look");
  assert.equal(look("time", "auto").getAttribute("aria-pressed"), "true");
  const u0 = b.D.state().undo;
  look("time", "night").click();
  assert.deepEqual(plain(b.D.state().design.look), { time: "night", trees: "normal", crowd: "normal" });
  assert.equal(b.D.state().undo, u0 + 1, "one UNDO entry");
  assert.equal(look("time", "night").getAttribute("aria-pressed"), "true");
  assert.equal(look("time", "auto").getAttribute("aria-pressed"), "false");
  assert.equal(b.D.setLook("time", "night"), false, "no-op on the same value");
  assert.equal(b.D.setLook("time", "midnight"), false, "unknown values are refused");
  assert.equal(b.D.setLook("trees", "many"), true);
  assert.equal(b.D.setLook("crowd", "packed"), true);
  assert.deepEqual(plain(b.D.state().design.look), { time: "night", trees: "many", crowd: "packed" });
  // The options are part of the circuit: the id moves, and back to all-default stores none.
  const idLook = b.C.sanitize(b.D.state().design).id;
  for (const [k, v] of [["time", "auto"], ["trees", "normal"], ["crowd", "normal"]]) b.D.setLook(k, v);
  assert.equal(b.D.state().design.look, undefined, "all defaults → no look stored");
  assert.notEqual(b.C.sanitize(b.D.state().design).id, idLook);
  assert.equal(b.D.undo(), true);
  assert.deepEqual(plain(b.D.state().design.look), { time: "auto", trees: "normal", crowd: "packed" }, "UNDO restores the previous look");
  // CSS contract: LOOK tiles live in editor.css without new class tokens.
  const css = read("css/editor.css");
  assert.match(css, /#trackdesigner \.td-chips\[data-role="themes"\]\s*\{/, "theme grid");
  assert.match(css, /#trackdesigner \.td-chips\[data-role="themes"\] \.swatch\s*\{/, "theme swatch paint box");
  assert.match(css, /forced-colors: active[\s\S]*\[data-role="themes"\][\s\S]*forced-color-adjust:\s*none/, "swatch colour survives forced-colors");
  // Phone default DESIGNER SIZE 75 % × ui-scale 0.7 → zoom 0.525; a bare 16 px
  // --fs-micro painted ~8.4 px on UNDO/REDO/FIT. Floor against --td-zoom.
  // Prefer equal(+.test) over a source-pin regex assert — assertPinsAll is at ceiling.
  assert.equal(/#trackdesigner\s*\{[^}]*--td-fs-floor:\s*calc\(12px\s*\/\s*var\(--td-zoom\)\)[^}]*--fs-micro:\s*max\(14px,\s*var\(--td-fs-floor\)\)/s.test(css), true,
    "designer text floors at 12 painted px via --td-fs-floor");
  assert.equal(/#trackdesigner\s+\.td-rail\s*\{[^}]*scroll-padding-bottom:\s*calc\(var\(--tap-paint\)\s*\+\s*var\(--gap\)\)/s.test(css), true,
    "rail scroll-padding-bottom clears the SAVE foot");
  const zoom = 0.7 * 0.75;
  assert.equal((12 / zoom) * zoom >= 11.99 && 16 * zoom < 10, true, "floor paints ≥ 12 px; pre-fix LARGE micro was under 10");
});

// ── Banking UI + kerb styles + berms (overhaul E+F+G) ──────────────────────
test("ELEVATION mode exposes BANKING & KERBS: FLAT/SAUSAGE/RUMBLE + BERMS ON/OFF; undo restores", () => {
  const b = bootScreen();
  openGreen(b);
  const bank = b.root.querySelector('[data-role="bank-kerbs"]');
  assert.ok(bank, "bank-kerbs group is built");
  assert.equal(bank.hidden, true, "hidden outside elevation");
  b.D.setMode("elevation");
  assert.equal(bank.hidden, false, "shown in elevation");
  const kerbs = bank.querySelector('[data-role="kerb-style"]');
  assert.deepEqual([...kerbs.children].map((c) => c.textContent), ["FLAT", "SAUSAGE", "RUMBLE"]);
  assert.equal(kerbs.children[0].getAttribute("aria-pressed"), "true", "flat is default");
  const u0 = b.D.state().undo;
  kerbs.children[1].click();
  assert.equal(b.D.state().design.kerbStyle, "sausage");
  assert.equal(b.D.state().undo, u0 + 1);
  assert.equal(kerbs.children[1].getAttribute("aria-pressed"), "true");
  assert.equal(b.D.setKerbStyle("sausage"), false, "same style is no edit");
  assert.equal(b.D.setKerbStyle("rumble"), true);
  assert.equal(b.D.state().design.kerbStyle, "rumble");
  const berms = bank.querySelector('[data-role="berms"]');
  assert.deepEqual([...berms.children].map((c) => c.textContent), ["BERMS ON", "BERMS OFF"]);
  assert.equal(berms.children[0].getAttribute("aria-pressed"), "true", "berms on by default");
  assert.equal(b.D.setBerms(false), true);
  assert.equal(b.D.state().design.berms, false);
  assert.equal(berms.children[1].getAttribute("aria-pressed"), "true");
  assert.equal(b.D.setBerms(false), false);
  assert.equal(b.D.undo(), true);
  assert.equal(b.D.state().design.berms, undefined, "undo restores default (absent = ON)");
  assert.equal(b.D.undo(), true);
  assert.equal(b.D.state().design.kerbStyle, "sausage");
});

test("HOWTO elevation step names bank, kerb styles and berms", () => {
  const b = bootScreen();
  const elev = b.D.HOWTO.STEPS.find((s) => s.title === "Elevation");
  assert.ok(elev, "Elevation step exists");
  assert.match(elev.text, /BANK/i);
  assert.match(elev.text, /sausage/i);
  assert.match(elev.text, /rumble/i);
  assert.match(elev.text, /BERMS/i);
});

test("SCENERY props palette: place at selected point, remove last, caps, UNDO, save keeps props", () => {
  const b = bootScreen();
  openGreen(b);
  b.D.setMode("scenery");
  const P = b.ctx.TrackDesignerProps;
  assert.ok(P, "TrackDesignerProps is on the FULL boot");
  const chips = walk(b.root).filter((e) => e.dataset && e.dataset.prop);
  assert.equal(chips.map((e) => e.dataset.prop).join(","), P.KINDS.join(","), "one chip per kind");
  assert.ok(walk(b.root).find((e) => e.dataset && e.dataset.role === "props"), "props row");
  assert.ok(walk(b.root).find((e) => e.dataset && e.dataset.role === "prop-actions"), "place/remove");
  // Select point 3, place a stand.
  assert.equal(b.D.state().propKind, "stand", "default kind");
  assert.equal(b.D.setPropKind("stand"), false, "no-op on the same kind");
  assert.equal(b.D.setPropKind("gantry"), true);
  assert.equal(b.D.setPropKind("stand"), true);
  assert.equal(b.D.state().propKind, "stand");
  // Force selection via cyclePoint
  b.D.cyclePoint(1); b.D.cyclePoint(1); b.D.cyclePoint(1);
  const u0 = b.D.state().undo;
  assert.equal(b.D.placeProp(), true);
  assert.equal(b.D.state().design.props.length, 1);
  assert.equal(b.D.state().design.props[0].kind, "stand");
  assert.equal(b.D.state().undo, u0 + 1);
  assert.equal(b.D.setPropKind("billboard"), true);
  assert.equal(b.D.placeProp("billboard"), true);
  assert.equal(b.D.state().design.props.length, 2);
  assert.equal(b.D.removeProp("billboard"), true);
  assert.equal(b.D.state().design.props.length, 1);
  assert.equal(b.D.state().design.props[0].kind, "stand");
  assert.equal(b.D.undo(), true);
  assert.equal(b.D.state().design.props.length, 2, "UNDO restores the removed board");
  // Cap: fill stands.
  b.D.setPropKind("stand");
  let guard = 0;
  while (b.D.placeProp("stand") && guard++ < 20) { /* fill */ }
  assert.equal(P.counts(b.D.state().design.props).stand, P.CAPS.stand);
  assert.equal(b.D.placeProp("stand"), false, "at the stand cap");
  const saved = b.D.save();
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const stored = b.C.get(saved.id);
  assert.ok(stored.props && stored.props.length >= 1, "props persist in CustomTracks");
  const listed = b.Tracks.LIST.find((t) => t.id === saved.id);
  assert.equal(typeof listed.scenery, "function", "saved def still carries scenery");
});

test("scenery discovery filters without changing the circuit; atmosphere presets undo atomically", () => {
  const b = bootScreen(); openGreen(b); b.D.setMode("scenery");
  const by = (key, value) => walk(b.root).find((e) => e.dataset && e.dataset[key] === value);
  const visible = () => walk(b.root).filter((e) => e.dataset && e.dataset.theme && !e.hidden).map((e) => e.dataset.theme);
  const search = b.root.querySelector('[aria-label="Find a scenery theme"]');
  const before = plain(b.D.state().design), undo = b.D.state().undo;
  by("category", "night").click();
  assert.deepEqual(visible(), ["desertnight", "marina", "twilight", "stadium"]);
  search.value = "floodlit sand"; b.dom.dispatch(search, { type: "input" });
  assert.deepEqual(visible(), ["desertnight"], "search includes descriptions and intersects the category");
  search.value = "no matching world"; b.dom.dispatch(search, { type: "input" });
  assert.deepEqual(visible(), []);
  assert.match(by("role", "theme-results").textContent, /No themes found/);
  b.root.querySelector('[aria-label="Clear theme search and filters"]').click();
  assert.equal(visible().length, 30);
  assert.deepEqual(plain(b.D.state().design), before, "browsing never edits the circuit");
  assert.equal(b.D.state().undo, undo);
  by("preset", "golden").click();
  assert.deepEqual(plain(b.D.state().design.look), { time: "dusk", trees: "many", crowd: "few" });
  assert.equal(b.D.state().undo, undo + 1);
  assert.equal(by("preset", "golden").getAttribute("aria-pressed"), "true");
  by("preset", "golden").click();
  assert.equal(b.D.state().undo, undo + 1, "reapplying the same preset is a no-op");
  b.D.undo(); assert.deepEqual(plain(b.D.state().design), before);
  by("preset", "race").click();
  assert.equal(b.D.state().design.look.time, "night");
  assert.equal(b.D.state().design.look.crowd, "packed");
  by("preset", "default").click();
  assert.equal(b.D.state().design.look, undefined, "default stays compatible with old designs");
});

test("prop inspector places on either side, clamps gaps, removes exactly one object and round-trips", async () => {
  const b = bootScreen(); openGreen(b); b.D.setMode("scenery");
  const by = (key, value) => walk(b.root).find((e) => e.dataset && e.dataset[key] === value);
  by("side", "-1").click();
  b.root.querySelector('[aria-label="ROADSIDE GAP m up"]').click();
  assert.equal(b.D.placeProp(), true);
  assert.equal(b.D.state().design.props[0].side, -1);
  assert.equal(b.D.state().design.props[0].gap, 20);
  b.D.setPropKind("billboard"); by("side", "1").click(); b.D.placeProp();
  assert.equal(b.D.state().design.props[1].side, 1);
  assert.equal(b.D.state().design.props[1].gap, 9, "each kind keeps its own spacing");
  for (let i = 0; i < 8; i++) b.root.querySelector('[aria-label="ROADSIDE GAP m down"]').click();
  b.D.placeProp(); assert.equal(b.D.state().design.props[2].gap, 6, "matches the renderer clearance floor");
  const original = plain(b.D.state().design.props);
  b.root.querySelector('[aria-label="Remove placed stand 1"]').click();
  assert.deepEqual(plain(b.D.state().design.props), original.slice(1));
  assert.equal(b.D.removeProp("stand"), false, "missing kind never removes a different prop");
  b.D.undo(); assert.deepEqual(plain(b.D.state().design.props), original);
  const decoded = await b.CD.decode(await b.D.shareCode());
  assert.equal(decoded.ok, true);
  assert.deepEqual(plain(decoded.design.props), original);
  const saved = b.D.save(); assert.equal(saved.ok, true);
  assert.deepEqual(plain(b.C.get(saved.id).props), original);
  b.D.setPropKind("gantry");
  assert.equal(by("role", "prop-side").hidden, true);
  assert.equal(by("role", "prop-gap").hidden, true, "gantries span the road");
  b.D.placeProp(); assert.equal(b.D.state().design.props.at(-1).gap, 0);
});

test("the OBJECTS tab label counts placed objects after a refresh on the objects tab; other tabs keep their names (#11666 E3)", () => {
  const b = bootScreen(); openGreen(b); b.D.setMode("scenery");
  const by = (key, value) => walk(b.root).find((e) => e.dataset && e.dataset[key] === value);
  const objects = by("scenerySection", "objects");
  objects.click();
  assert.equal(objects.getAttribute("aria-selected"), "true");
  const total = b.ctx.TrackDesignerProps.TOTAL;
  b.D.setPropKind("stand");
  assert.equal(b.D.placeProp(), true);
  assert.equal(objects.textContent, "OBJECTS 1/" + total, "the refresh writes the count onto the objects tab itself");
  assert.equal(by("scenerySection", "themes").textContent, "THEMES");
  assert.equal(by("scenerySection", "atmosphere").textContent, "ATMOSPHERE");
});

test("scenery sections are navigable without edits; paired section placement and object edits undo atomically", () => {
  const b = bootScreen(); openGreen(b); b.D.setMode("scenery");
  const by = (key, value) => walk(b.root).find((e) => e.dataset && e.dataset[key] === value);
  const undo = b.D.state().undo;
  const themes = by("scenerySection", "themes"), atmosphere = by("scenerySection", "atmosphere"), objects = by("scenerySection", "objects");
  assert.equal(themes.getAttribute("aria-selected"), "true");
  assert.equal(by("role", "prop-inspector").hidden, true);
  b.dom.dispatch(themes, { type: "keydown", key: "ArrowRight", preventDefault() {} });
  assert.equal(atmosphere.getAttribute("aria-selected"), "true");
  assert.equal(b.dom.document.activeElement, atmosphere);
  b.dom.dispatch(atmosphere, { type: "keydown", key: "ArrowLeft", altKey: true, preventDefault() { assert.fail("swallowed Alt+Left, the browser's Back"); } });
  assert.equal(b.dom.document.activeElement, atmosphere);
  objects.click();
  assert.equal(by("role", "prop-inspector").hidden, false);
  assert.equal(by("role", "atmosphere").hidden, true);
  assert.equal(b.D.state().undo, undo, "tab navigation never changes the design");
  by("preset", "festival").click();
  assert.deepEqual(plain(b.D.state().design.look), { time: "dusk", trees: "many", crowd: "packed" });
  b.D.undo();
  b.D.setPropKind("hedge"); b.D.selectRange(b.D.state().design.pts.length - 8, 8);
  by("placementMode", "range").click(); by("side", "0").click();
  assert.equal(b.D.placeProp(), true);
  const placed = plain(b.D.state().design.props);
  assert.equal(placed.length, 6); assert.equal(b.D.state().undo, undo + 1);
  assert.deepEqual(placed.map((p) => p.side), [-1, 1, -1, 1, -1, 1]);
  assert.equal(b.D.placeProp(), false, "a whole over-cap row is refused");
  assert.equal(b.D.state().undo, undo + 1);
  b.root.querySelector('[aria-label="Edit placed hedge 1"]').click();
  assert.equal(by("role", "prop-editor").hidden, false);
  const lap = b.root.querySelector('[aria-label="Placed object lap percentage"]'); lap.value = "35";
  const gap = b.root.querySelector('[aria-label="Placed object roadside gap in metres"]'); gap.value = "22";
  const apply = walk(by("role", "prop-editor")).find((e) => e.tagName === "BUTTON" && e.textContent === "APPLY"); apply.click();
  assert.ok(Math.abs(b.D.state().design.props[0].s - 0.35) < 1e-4);
  assert.equal(b.D.state().design.props[0].gap, 22);
  assert.deepEqual(plain(b.D.state().design.props.slice(1)), placed.slice(1));
  b.D.undo(); assert.deepEqual(plain(b.D.state().design.props), placed);
  b.D.undo(); assert.equal(b.D.state().design.props, undefined);
  by("placementMode", "point").click(); by("side", "1").click(); b.D.setPropKind("palms");
  b.D.placeProp(); b.D.selectRange(12); assert.equal(b.D.copyPropAt(0), true);
  assert.equal(b.D.state().design.props.length, 2);
  assert.notEqual(b.D.state().design.props[0].s, b.D.state().design.props[1].s);
  b.D.undo(); assert.equal(b.D.state().design.props.length, 1);
  b.D.close();
});

test("object categories, numeric gap and section swap are preferences; new objects undo and save", () => {
  const b = bootScreen(); openGreen(b); b.D.setMode("scenery");
  const by = (key, value) => walk(b.root).find((e) => e.dataset && e.dataset[key] === value);
  const undo = b.D.state().undo;
  by("objectCategory", "nature").click();
  assert.equal(by("prop", "pines").hidden, false); assert.equal(by("prop", "marshal").hidden, true);
  by("prop", "pines").click();
  const gap = b.root.querySelector('[aria-label="Roadside gap in metres"]');
  gap.value = "33"; b.dom.dispatch(gap, { type: "change" });
  b.D.selectRange(4, 16); by("placementMode", "range").click();
  b.root.querySelector('[aria-label="Swap scenery section start and end"]').click();
  assert.equal(b.D.state().sel, 16); assert.equal(b.D.state().span, 4);
  assert.equal(b.D.state().undo, undo, "browsing and placement preferences do not create edits");
  b.D.placeProp(); assert.equal(b.D.state().design.props.length, 3);
  assert.ok(b.D.state().design.props.every((p) => p.kind === "pines" && p.gap === 33));
  const saved = b.D.save(); assert.equal(saved.ok, true); assert.equal(b.C.get(saved.id).props.length, 3);
  b.D.undo(); assert.equal(b.D.state().design.props, undefined);
  gap.value = "1"; b.dom.dispatch(gap, { type: "change" }); assert.equal(gap.value, "20");
  b.root.querySelector('[aria-label="Reset roadside gap for selected object"]').click(); assert.equal(gap.value, "28");
  by("objectCategory", "venue").click();
  assert.equal(by("prop", "pines").hidden, true); assert.equal(by("prop", "marshal").hidden, false);
  by("prop", "marshal").click(); by("placementMode", "point").click(); b.D.placeProp();
  assert.equal(b.D.state().design.props[0].kind, "marshal");
  b.D.close();
});

test("SCENERY props: REVERSE / START HERE remap s; RANDOMISE clears props", () => {
  const b = bootScreen();
  openGreen(b);
  b.D.setMode("scenery");
  b.D.cyclePoint(1); b.D.cyclePoint(1); b.D.cyclePoint(1);
  const sel = b.D.state().sel;
  assert.ok(sel > 0);
  assert.equal(b.D.placeProp("stand"), true);
  const s0 = b.D.state().design.props[0].s;
  const expectFlip = ((1 - s0) % 1 + 1) % 1;
  assert.equal(b.D.reverse(), true);
  const sRev = b.D.state().design.props[0].s;
  assert.ok(Math.abs(sRev - expectFlip) < 1e-6, "REVERSE flips prop s: " + s0 + " → " + sRev + " (want " + expectFlip + ")");
  // START HERE at a mid point: the prop keeps its place on the built road.
  const pts = b.D.state().design.pts;
  const N = pts.length;
  const iStart = Math.floor(N / 3);
  const spot = builtAt(b, plain(pts), sRev);
  assert.equal(b.D.setStart(iStart), true);
  const sStart = b.D.state().design.props[0].s;
  assert.notEqual(sStart, sRev, "START HERE remaps prop s");
  samePlace(builtAt(b, plain(b.D.state().design.pts), sStart), spot, 0.5, "START HERE keeps the prop on its road");
  // Delete a point (remapZones path): prop still present and remapped, not stranded at old s.
  const sBeforeDel = sStart;
  const delAt = Math.min(2, b.D.state().design.pts.length - 1);
  assert.equal(b.D.deletePoint(delAt), true);
  assert.ok(b.D.state().design.props && b.D.state().design.props.length === 1, "delete keeps the prop");
  assert.notEqual(b.D.state().design.props[0].s, sBeforeDel, "delete remaps prop s away from the pre-delete fraction");
  // RANDOMISE replaces the loop — authored props must not strand on the new shape.
  assert.equal(b.D.randomise(42), true);
  assert.equal(b.D.state().design.props, undefined, "RANDOMISE clears props");
});

test("map ranges have immediate LOWER / RAISE controls in EDIT; offsets preserve hills, limits, selection and undo", () => {
  const b = bootHooked(); openGreen(b);
  const n = b.D.state().design.pts.length;
  const heights = Array.from({ length: n }, (_, i) => i % 4);
  b.D.setHeights(heights, 0); b.D.setMode("edit"); b.D.setSelectionMode("range");
  const box = walk(b.root).find(e => e.dataset.role === "selection-height");
  const raise = box.querySelector('[aria-label="Raise selected points"]');
  const lower = box.querySelector('[aria-label="Lower selected points"]');
  const amount = box.querySelector('input');
  b.root.querySelector('.td-rail').scrollTop = 900;
  b.hooks.onSelect(n - 2, 1);
  assert.equal(b.root.querySelector('.td-rail').scrollTop, 0, "map selection reveals height controls");
  assert.equal(box.hidden, false);
  const kids = [...box.parentNode.children], picker = kids.findIndex((e) => e.dataset.role === "point-picker");
  assert.ok(picker >= 0 && kids.indexOf(box) === picker + 1, "the box opens under PREV / # / NEXT, never above it (#15718)");
  assert.match(box.children[0].textContent, /HEIGHT CHANGE \(m\) · 4 POINTS/);
  amount.value = "2.5"; b.dom.dispatch(amount, { type: "change" });
  const before = plain(b.D.state()); raise.click();
  let after = plain(b.D.state());
  assert.equal(after.mode, "edit"); assert.equal(after.selectionMode, "range");
  assert.deepEqual([after.sel, after.span], [n - 2, 1]);
  assert.equal(after.undo, before.undo + 1);
  for (let i = 0; i < n; i++) assert.equal(after.design.heights[i], heights[i] + (i >= n - 2 || i <= 1 ? 2.5 : 0));
  assert.equal(after.elevationHeat, true);
  b.D.undo(); assert.deepEqual(plain(b.D.state().design.heights), heights);
  b.D.selectRange(n - 2, 1); lower.click();
  for (let i = 0; i < n; i++) assert.equal(b.D.state().design.heights[i], heights[i] - (i >= n - 2 || i <= 1 ? 2.5 : 0));
  const limit = b.ctx.CustomTracks.LIMITS.rise;
  const high = heights.slice(); high[0] = limit - 1; high[1] = limit - 4;
  b.D.setHeights(high, 0); b.D.selectRange(0, 1);
  amount.value = "5"; b.dom.dispatch(amount, { type: "change" }); raise.click();
  after = plain(b.D.state());
  assert.equal(after.design.heights[0], limit); assert.equal(after.design.heights[1], limit - 3, "whole group stops together");
  raise.click(); assert.equal(b.D.state().undo, after.undo, "at limit is a no-op");
  b.D.selectRange(-1, -1); assert.equal(box.hidden, true);
});

test("SELECT END arms a touch-friendly span; stamp REPLACE uses it; group elev offsets the span", () => {
  const b = bootHooked();
  openGreen(b);
  const end = chipsIn(b.root, "SELECT END")[0];
  assert.ok(end, "SELECT END chip in 4 DETAILS");
  assert.equal(end.disabled, true, "disabled with no selection");
  // Tap point 4, arm SELECT END, tap point 8 → span.
  b.hooks.onPick(4, {});
  assert.equal(b.D.armSpanEnd(), true);
  assert.equal(b.D.state().spanArm, true);
  b.hooks.onPick(8, {});
  assert.deepEqual([b.D.state().sel, b.D.state().span, b.D.state().spanArm], [4, 8, false]);
  assert.equal(end.textContent, "SPAN 5–9", "chip names the selected group");
  // Stamp REPLACE THE SELECTED SPAN with CORNER.
  b.D.setTool("corner");
  const replace = chipsIn(b.root, "REPLACE THE SELECTED SPAN")[0];
  assert.ok(replace, "CORNERS offers REPLACE for the group");
  const pts0 = plain(b.D.state().design.pts);
  assert.equal(b.D.applyStamp(4, 8), true);
  assert.notDeepEqual(plain(b.D.state().design.pts), pts0, "REPLACE rewrites the span");
  // Group elev on the restored loop (keep the hooked canvas — do not re-init).
  assert.equal(b.D.undo(), true, "UNDO the stamp");
  b.D.setTool("select");
  b.hooks.onPick(5, {});
  b.hooks.onPick(9, { shiftKey: true });
  assert.deepEqual([b.D.state().sel, b.D.state().span], [5, 9]);
  b.D.setMode("elevation");
  const hs0 = plain(b.D.state().design.heights);
  for (let i = 5; i <= 9; i++) assert.equal(hs0[i], 0);
  // Seed relative hills, then offset via POINT m.
  const seeded = hs0.slice();
  for (let i = 5; i <= 9; i++) seeded[i] = (i - 5);
  assert.equal(b.D.setHeights(seeded, 5), true);
  assert.equal(b.D.setNodeHeight(5, 3), true, "POINT m on a span offsets the group");
  const hs = plain(b.D.state().design.heights);
  for (let i = 5; i <= 9; i++) assert.equal(hs[i], (i - 5) + 3, "point " + i);
  assert.equal(hs[0], 0, "outside the span stays flat");
  assert.deepEqual([b.D.state().sel, b.D.state().span], [5, 9], "span selection survives group elev");
});

test("POINT m range offsets stop the whole selection at either height bound", () => {
  const b = bootHooked(); openGreen(b);
  for (const sign of [1, -1]) {
    const heights = b.D.state().design.heights.map(() => 0);
    heights[3] = sign * 58; heights[4] = sign * 59;
    b.D.setHeights(heights, 3); b.D.selectRange(3, 4);
    assert.equal(b.D.setNodeHeight(3, sign * 60), true);
    assert.deepEqual(plain(b.D.state().design.heights.slice(3, 5)), [sign * 59, sign * 60]);
    const undoCount = b.D.state().undo;
    assert.equal(b.D.setNodeHeight(3, sign * 60), false, "limit is a no-op, not a flattened hill");
    assert.equal(b.D.state().undo, undoCount);
    assert.equal(b.D.state().design.heights[2], 0);
    b.D.undo(); assert.deepEqual(plain(b.D.state().design.heights), heights);
  }
  b.D.close();
});

// ── stale design state must not leak into a NEW loop ────────────────────────
const hilly = (b, extra) => b.C.sanitize(design(Object.assign({
  pts: ellipse(36, 800, 500),
  heights: ellipse(36).map((_, i) => Math.round(30 * Math.sin(i / 3) * 4) / 4),
  elevations: [{ s: 0.5, halfM: 400, rise: 25 }],
}, extra)));

test("RANDOMISE · TRACK OF THE DAY · FAST judge a candidate against the look only, never the old loop's elevations", async () => {
  const b = bootScreen();
  b.D.init(b.G, { custom: b.C, root: b.root }); b.D.open();
  // A hilly start used to fail 12/12: the old heights were applied to the new loop (a grade RED).
  b.D.load(hilly(b), "import");
  assert.equal(b.D.randomise(101), true, "RANDOMISE finds a clean loop after an ELEVATION edit");
  // "The same circuit for everyone": a flat start and a hilly start roll the same day's loop.
  const day = "2026-10-09";
  b.D.load(b.C.sanitize(design({ pts: ellipse(36, 800, 500) })), "import");
  assert.equal(b.D.trackOfTheDay(day), true);
  const flat = plain(b.D.state().design);
  b.D.load(hilly(b), "import");
  assert.equal(b.D.trackOfTheDay(day), true);
  const rolled = plain(b.D.state().design);
  assert.deepEqual(rolled.pts, flat.pts, "same pts from a hilly start as from a flat one");
  assert.equal(rolled.seed, flat.seed);
  b.D.load(hilly(b), "import");
  assert.equal(await b.D.designed("FAST", 4242), true);
  assert.equal(b.D.state().candidates.length, 4, "FAST fills four cards from a hilly start");
});

test("every action that starts a new loop clears the old loop's zones, bridges, turns and props", async () => {
  const b = bootScreen();
  b.D.init(b.G, { custom: b.C, root: b.root }); b.D.open();
  const stale = () => b.C.sanitize(design({
    pts: ellipse(36, 800, 500),
    hwZones: [{ s0: 0.2, s1: 0.3, hw: 5.5, ease: 0.02 }],
    bankZones: [{ frac: 0.4, angleDeg: 6, widthM: 120 }],
    elevations: [{ s: 0.5, halfM: 300, rise: 6 }],
    bridges: [{ s: 0.8, halfM: 160, rise: 8 }],
    turns: [0.1, 0.4, 0.7],
    props: [{ kind: "stand", s: 0.3, side: 1, gap: 18 }],
  }));
  const clean = (what) => {
    const d = b.D.state().design;
    assert.deepEqual(plain([d.hwZones, d.bankZones, d.elevations, d.bridges, d.turns]), [[], [], [], [], []], what + ": zone lists empty");
    assert.equal(d.props, undefined, what + ": no authored props");
  };
  b.D.load(stale(), "import"); assert.ok(b.D.state().design.props.length === 1, "the fixture carries a prop");
  assert.equal(b.D.randomise(101), true); clean("RANDOMISE");
  const path = [];
  for (let i = 0; i < 160; i++) { const t = i / 160 * Math.PI * 2; path.push([Math.cos(t) * 700, Math.sin(t) * 420 + 60 * Math.sin(3 * t)]); }
  b.D.load(stale(), "import");
  assert.equal(b.D.freehand(path), true); clean("DRAW");
  b.D.load(stale(), "import");
  assert.equal(await b.D.designed("FAST", 4242), true);   // the cards are this design's: a load drops them (#11791 A2)
  assert.equal(b.D.useCandidate(0), true); clean("USE");
  b.D.load(stale(), "import");
  assert.equal(b.D.startFrom("monza"), true); clean("START FROM");
});

test("REVERSE keeps each authored prop on the same bank (its side is relative to the travel direction)", () => {
  const b = bootScreen();
  b.D.init(b.G, { custom: b.C, root: b.root }); b.D.open();
  const pts = ellipse(36, 800, 500), N = pts.length, i = 10;
  const s = b.ctx.TrackDesignerProps.pointFrac(pts, i);
  b.D.load(b.C.sanitize(design({ pts, props: [{ kind: "stand", s, side: 1, gap: 18 }, { kind: "billboard", s: b.ctx.TrackDesignerProps.pointFrac(pts, 20), side: -1, gap: 12 }] })), "import");
  // A prop's world offset: side × the right-hand normal of the travel direction at its node.
  const before = plain(b.D.state().design);
  const at = (d, kind, k) => { const p = d.props.find((x) => x.kind === kind), P = d.pts, a = P[(k - 1 + N) % N], c = P[(k + 1) % N], tx = c[0] - a[0], tz = c[1] - a[1], m = Math.hypot(tx, tz); return [p.side * tz / m, p.side * -tx / m]; };
  assert.equal(b.D.reverse(), true);
  const after = plain(b.D.state().design);
  // Point k of the old loop is point N − k on the reversed loop (point 0 stays).
  for (const [kind, k] of [["stand", 10], ["billboard", 20]]) {
    const o = at(before, kind, k), r = at(after, kind, N - k);
    assert.ok(o[0] * r[0] + o[1] * r[1] > 0.99, kind + " stays on the same bank after REVERSE: " + o + " vs " + r);
  }
  assert.deepEqual(after.props.map((p) => p.kind + p.side).sort(), ["billboard1", "stand-1"], "the stored side is flipped with the travel direction");
  // START HERE moves the line, not the travel direction: sides stay as they are.
  const sides = after.props.map((p) => p.kind + p.side).sort();
  assert.equal(b.D.setStart(5), true);
  assert.deepEqual(b.D.state().design.props.map((p) => p.kind + p.side).sort(), sides, "START HERE leaves prop sides alone");
});

test("an inserted point takes the heights of its neighbours, not 0 m (no notch mid-hill)", () => {
  const b = bootScreen();
  b.D.init(b.G, { custom: b.C, root: b.root }); b.D.open();
  const pts = ellipse(36, 800, 500);
  const heights = pts.map((_, i) => (i === 10 || i === 11 ? 10 : 0));
  b.D.load(b.C.sanitize(design({ pts, heights })), "import");
  const d = plain(b.D.state().design);
  // A shape stamped after point 10 inserts new points between the two 10 m points.
  b.D.setTool("straight");
  assert.equal(b.D.applyStamp(10, 10), true);
  const h = plain(b.D.state().design.heights), P = plain(b.D.state().design.pts);
  assert.equal(h.length, P.length);
  const k10 = P.findIndex((p) => p[0] === d.pts[10][0] && p[1] === d.pts[10][1]);
  assert.equal(h[k10], 10, "the kept point keeps its height");
  assert.ok(h[k10 + 1] > 0, "the point inserted after a 10 m point is not a 0 m notch: " + h.slice(k10, k10 + 4));
});

test("selection controls synchronize both views; elevation edits keep the range and undo once", () => {
  const b = bootScreen(); openGreen(b);
  const before = b.D.state(), n = before.design.pts.length;
  b.D.setMode("elevation");
  b.D.setSelectionMode("range");
  b.D.selectRange(2, 5);
  const strip = b.root.querySelector('canvas[data-role="profile"]');
  assert.match(strip.getAttribute("aria-label"), /Span 3–6 \(4 points\)/);
  assert.equal(b.D.state().undo, before.undo, "selection stays outside history");
  const height = walk(b.root).find((e) => e.getAttribute("aria-label") === "Selected point height in metres");
  b.D.setSelectionMode("point");
  assert.equal(b.D.state().span, 5, "switching to height dragging retains the group");
  height.value = "3.25";
  b.dom.dispatch(height, { type: "keydown", key: "Enter", preventDefault() {} });
  const raised = b.D.state();
  assert.equal(raised.undo, before.undo + 1);
  assert.deepEqual([raised.sel, raised.span], [2, 5]);
  for (let i = 0; i < n; i++) assert.equal(raised.design.heights[i], i >= 2 && i <= 5 ? 3.25 : 0);
  b.D.undo();
  assert.deepEqual(b.D.state().design.heights, before.design.heights);
  assert.doesNotMatch(strip.getAttribute("aria-label"), /Span 3–6/, "undo clears selection on both views");
  b.D.selectRange(n - 2, 1);
  b.D.setNodeHeight(n - 2, 2);
  const wrap = b.D.state().design.heights;
  for (let i = 0; i < n; i++) assert.equal(wrap[i], i >= n - 2 || i <= 1 ? 2 : 0, "wrapped range follows driving order");
  b.D.selectRange(-1);
  assert.equal(b.D.adjustElevation("zero"), false, "empty selection cannot edit the whole track");
  b.D.close();
});

test("level, smooth and zero affect only selected heights and retain smooth endpoints", () => {
  const b = bootScreen(); openGreen(b);
  const n = b.D.state().design.pts.length, hs = new Array(n).fill(0);
  hs[2] = 2; hs[3] = 10; hs[4] = 2; hs[5] = 4;
  b.D.setHeights(hs); b.D.selectRange(2, 5);
  let undo = b.D.state().undo;
  assert.equal(b.D.adjustElevation("smooth"), true);
  let out = b.D.state();
  assert.equal(out.undo, undo + 1);
  assert.deepEqual(plain(out.design.heights.slice(2, 6)), [2, 6, 4.5, 4]);
  assert.equal(out.design.heights[1], 0); assert.equal(out.design.heights[6], 0);
  assert.equal(b.D.adjustElevation("level"), true);
  assert.deepEqual(plain(b.D.state().design.heights.slice(2, 6)), [2, 2, 2, 2]);
  assert.equal(b.D.adjustElevation("zero"), true);
  assert.ok(b.D.state().design.heights.every((h) => h === 0));
  assert.equal(b.D.adjustElevation("zero"), false, "no-op does not add undo");
  b.D.close();
});

test("deleting the start point retains every surviving point's elevation, with undo", () => {
  const b = bootScreen(); const d = openGreen(b);
  d.heights = d.pts.map((_, i) => i / 4);
  b.D.load(d); b.D.deletePoint(0);
  assert.deepEqual(plain(b.D.state().design.heights), d.heights.slice(1));
  assert.deepEqual(plain(b.D.state().design.pts), d.pts.slice(1));
  b.D.undo(); assert.deepEqual(plain(b.D.state().design.heights), d.heights);
  b.D.close();
});

test("dragging an interior elevation grip keeps both ends of the selected span", () => {
  const b = bootScreen(); const d = openGreen(b);
  b.D.setMode("elevation"); b.D.selectRange(2, 8); b.D.setSelectionMode("point");
  const strip = b.root.querySelector('canvas[data-role="profile"]');
  const pts = d.pts, c = [0];
  for (let i = 0; i < pts.length; i++) c.push(c[i] + Math.hypot(pts[(i + 1) % pts.length][0] - pts[i][0], pts[(i + 1) % pts.length][1] - pts[i][1]));
  const x = c[5] / c[pts.length] * 640;
  for (const [type, y] of [["pointerdown", 200], ["pointermove", 150], ["pointerup", 150]]) {
    b.dom.dispatch(strip, { type, pointerId: 1, pointerType: "mouse", button: 0, clientX: x, clientY: y, preventDefault() {} });
  }
  assert.deepEqual([b.D.state().sel, b.D.state().span], [2, 8]);
  const h = b.D.state().design.heights;
  assert.ok(h[5] > 0); assert.equal(h[2], h[5]); assert.equal(h[8], h[5]); assert.equal(h[1], 0);
  b.D.close();
});

// #11791 A2: load() kept the previous design's DESIGNED cards, so USE put the old loop on the new design.
test("load() drops the DESIGNED cards: USE cannot put the old loop on the newly loaded design (#11791 A2)", async () => {
  const b = bootScreen();
  openGreen(b);
  const other = plain(b.D.state().design);
  assert.equal(await b.D.designed("FAST", 21), true);
  assert.equal(b.D.state().candidates.length, 4);
  const grid = walk(panes(b)[0]).filter((e) => e.classList.contains("td-grid"))[1];
  b.D.load(Object.assign(other, { name: "Other" }));
  assert.equal(b.D.state().candidates.length, 0, "the cards belong to the design they came from");
  assert.equal(grid.hidden, true); assert.equal(grid.children.length, 0, "no stale cards on screen");
  assert.ok(chipsIn(panes(b)[0], "FAST").every((c) => c.getAttribute("aria-pressed") === "false"));
  assert.equal(b.D.useCandidate(0), false, "USE has nothing to commit");
  assert.equal(b.D.state().design.name, "Other");
  // A run still in flight is dropped too, not delivered onto the loaded design.
  const run = b.D.designed("FAST", 21);
  b.D.load(other);
  assert.equal(await run, false);
  assert.equal(b.D.state().candidates.length, 0);
});

// #11791 A3: an EXPORT ALL library past one circuit's 64 KB cap opens the library review on IMPORT and paste.
test("an EXPORT ALL library over 64 KB opens the library review on the IMPORT file and paste routes (#11791 A3)", async () => {
  const b = bootScreen(); openGreen(b);
  const draft = plain(b.D.state().design);
  const text = JSON.stringify({ format: b.C.COLLECTION_FORMAT, v: 1, items: [draft] }, null, 2).replace('"v": 1,', '"v": 1,' + " ".repeat(70 * 1024));
  assert.ok(text.length > 64 * 1024, text.length + " chars");
  assert.equal(await b.D.importFile({ size: text.length, text: async () => text }), true);
  assert.match(msgText(b), /Review 1 additions.*Nothing imported yet/);
  assert.equal(b.C.list().length, 0, "a review, not an import");
  b.D.cancelLibraryImport(false);
  assert.equal(await b.D.loadFrom(text), true, "the paste route takes the same door");
  assert.match(msgText(b), /Review 1 additions/);
  // A single circuit past 64 KB is still refused before JSON.parse names it a circuit.
  const fat = JSON.stringify({ design: draft }).replace("{", "{" + " ".repeat(70 * 1024));
  assert.equal(await b.D.loadFrom(fat), false);
  assert.equal(msgText(b), "That is too big to be an Apex 26 circuit (64 KB max)");
});

test("save after undo and redo replaces the current library record without duplicating", () => {
  const b = bootScreen(); openGreen(b);
  const first = b.D.save(); assert.equal(first.ok, true);
  b.D.setWidth(6); b.D.preview(); const second = b.D.save();
  assert.equal(second.ok, true); assert.notEqual(second.id, first.id);
  b.D.undo(); b.D.preview(); const restored = b.D.save();
  assert.equal(restored.id, first.id); assert.deepEqual(plain(b.D.state().library), [first.id]);
  b.D.redo(); b.D.preview(); const redone = b.D.save();
  assert.equal(redone.id, second.id); assert.deepEqual(plain(b.D.state().library), [second.id]);
  b.D.close();
});

test("MY CIRCUITS collection controls import atomically and leave the working draft intact", async () => {
  const b = bootScreen(); openGreen(b);
  assert.deepEqual(walk(b.root).find((e) => e.dataset.role === "library-files").children.map((e) => e.textContent), ["RECOVER PREVIOUS DRAFT", "EXPORT ALL", "IMPORT LIBRARY"]);
  const draft = plain(b.D.state().design), envelope = { format: b.C.COLLECTION_FORMAT, v: 1, items: [draft] };
  assert.equal(await b.D.importLibraryFile({ size: 1000, text: async () => JSON.stringify(envelope) }), true);
  assert.match(msgText(b), /Nothing imported yet/); assert.equal(b.C.list().length, 0);
  assert.equal(b.D.commitLibraryImport(), true);
  assert.match(msgText(b), /Imported 1 circuits/); assert.equal(b.C.list().length, 1);
  assert.deepEqual(plain(b.D.state().design), draft);
  b.ctx.Blob = Blob;
  let exported;
  b.ctx.NativeDownload = { viable: () => true, saveBlob: async (blob, name) => { exported = { name, data: JSON.parse(await blob.text()) }; } };
  assert.equal(await b.D.exportLibraryFile(), true);
  assert.equal(exported.name, "apex26-circuits.apextracks.json");
  assert.equal(exported.data.format, b.C.COLLECTION_FORMAT); assert.equal(exported.data.items.length, 1);
  assert.equal(await b.D.loadFrom(JSON.stringify(envelope)), true);
  assert.equal(b.D.commitLibraryImport(), true);
  assert.match(msgText(b), /Imported 0 circuits.*1 duplicates/);
  assert.equal(await b.D.importLibraryFile({ size: 1000, text: async () => JSON.stringify({ ...envelope, items: [draft, { pts: [] }] }) }), false);
  assert.match(msgText(b), /Circuit 2 failed validation.*Nothing imported/); assert.equal(b.C.list().length, 1);
  assert.equal(await b.D.importLibraryFile({ size: 2000000, text: async () => { throw new Error("must not read"); } }), false);
  assert.match(msgText(b), /too large/);
  b.ctx.GameStore.store.write = () => ({ ok: false, durable: false });
  assert.equal(await b.D.loadCollection({ ...envelope, items: [{ ...draft, seed: 17 }] }), true);
  assert.equal(b.D.commitLibraryImport(), false);
  assert.match(msgText(b), /Library storage write failed.*Nothing imported/);
  assert.equal(b.C.list().length, 1); assert.deepEqual(plain(b.D.state().design), draft);
  b.D.close();
});

test("first-save history keeps its library identity without linking another imported document", () => {
  const b = bootScreen(); openGreen(b);
  b.D.setWidth(6); b.D.preview(); const first = b.D.save();
  b.D.undo(); b.D.preview(); const restored = b.D.save();
  assert.equal(restored.ok, true); assert.notEqual(restored.id, first.id);
  assert.deepEqual(plain(b.D.state().library), [restored.id], "pre-first-save undo replaces, rather than adds");
  b.D.setName("MY UNSAVED LABEL");
  const imported = { ...b.D.state().design, seed: 876543, name: "OTHER DOCUMENT" };
  b.D.load(imported, "import"); b.D.preview(); const other = b.D.save();
  assert.equal(other.ok, true); assert.equal(b.C.list().length, 2);
  b.D.undo(); b.D.preview(); const back = b.D.save();
  assert.equal(back.id, restored.id); assert.equal(b.C.list().length, 2);
  assert.equal(b.C.get(other.id).name, "OTHER DOCUMENT", "saving the restored document does not replace the imported one");
  assert.equal(b.C.get(restored.id).name, "MY UNSAVED LABEL");
  b.D.close();
});

test("SAVE persists the current library identity across reload, even with 24 circuits", () => {
  for (const count of [1, 24]) {
    const b = bootPersistedScreen();
    b.D.init(b.G, { custom: b.C, root: b.root });
    b.D.open({ design: design() }); b.D.preview();
    const first = b.D.save(); assert.equal(first.durable, true);
    for (let i = 1; i < count; i++) assert.equal(b.C.upsert(design({ seed: 100 + i })).ok, true);
    b.D.setWidth(7.5); b.D.preview(); b.flushDraft();
    assert.equal(JSON.parse(b.disk.get("apex26.customTrackDraft")).originId, first.id);
    const saved = b.D.save(); assert.equal(saved.durable, true); assert.notEqual(saved.id, first.id);
    const draft = JSON.parse(b.disk.get("apex26.customTrackDraft"));
    assert.equal(draft.id, saved.id); assert.equal(draft.originId, saved.id);
    // Reload directly: CLOSE would itself rewrite the draft and mask the bug.
    const restored = bootPersistedScreen(new Map(b.disk));
    restored.D.init(restored.G, { custom: restored.C, root: restored.root });
    restored.D.open(); restored.D.setWidth(8); restored.D.preview();
    const edited = restored.D.save(); assert.equal(edited.ok, true, JSON.stringify(edited));
    assert.equal(restored.C.list().length, count, "reload edits replace rather than duplicate");
    assert.equal(restored.C.get(saved.id), null);
    assert.equal(restored.C.get(edited.id).baseHW, 8);
    b.D.close(); restored.D.close();
  }
});

test("SAVE preserves its nondurable warning and retries the draft identity when storage recovers", () => {
  const b = bootPersistedScreen();
  b.D.init(b.G, { custom: b.C, root: b.root });
  b.D.open({ design: design() }); b.D.preview();
  const first = b.D.save(); assert.equal(first.durable, true);
  b.D.setWidth(7.5); b.D.preview(); b.flushDraft();
  const before = b.disk.get("apex26.customTrackDraft");
  b.blockWrites(true);
  const failedDisk = b.D.save();
  assert.equal(failedDisk.ok, true); assert.equal(failedDisk.durable, false);
  assert.match(msgText(b), /storage is full.*may not survive a reload/);
  assert.equal(b.D.state().design.originId, failedDisk.id, "the session keeps its edited circuit");
  assert.equal(b.disk.get("apex26.customTrackDraft"), before, "failed disk writes do not change persisted identity");
  assert.equal(JSON.parse(b.disk.get("apex26.customTracks")).items[0].id, first.id);
  b.blockWrites(false);
  assert.equal(b.D.save().durable, true);
  assert.equal(JSON.parse(b.disk.get("apex26.customTrackDraft")).originId, failedDisk.id);
  assert.equal(JSON.parse(b.disk.get("apex26.customTracks")).items[0].id, failedDisk.id);
  b.D.close();
});

test("a refused SAVE leaves the draft's persisted library identity unchanged", () => {
  const b = bootPersistedScreen();
  let refuse = false;
  const custom = { ...b.C, upsert: (d, opts) => refuse ? { ok: false, reason: "write", id: "refused-id" } : b.C.upsert(d, opts) };
  b.D.init(b.G, { custom, root: b.root });
  b.D.open({ design: design() }); b.D.preview(); const first = b.D.save();
  b.D.setWidth(7.5); b.D.preview(); b.flushDraft();
  const before = b.disk.get("apex26.customTrackDraft");
  refuse = true;
  assert.equal(b.D.save().ok, false);
  assert.equal(b.D.state().design.originId, first.id);
  assert.equal(b.disk.get("apex26.customTrackDraft"), before);
  assert.equal(b.C.list().length, 1); assert.ok(b.C.get(first.id));
  b.D.close();
});

// 13-F1 refused this draft because building it froze the tab; validate.check now judges the polygon first and
// builds nothing. Refusing it put a random track in its place, and autosave then overwrote it (#15374 A10).
test("an autosaved draft over 20 km restores red and unbuilt, and stays the stored draft (#15374 A10, 13-F1)", () => {
  const zigzag = [];
  for (let i = 0; i < 40; i++) zigzag.push(i % 2 ? [-9000 + (i % 7) * 100, 9000 - i * 10] : [9000 - (i % 5) * 100, -9000 + i * 10]);
  for (const [name, pts] of [["LONG LOOP", ellipse(36, 4000, 3200)], ["ZIGZAG", zigzag]]) {
    const b = bootPersistedScreen(new Map([["apex26.customTrackDraft", JSON.stringify({ name, seed: 7, theme: "parkland", baseHW: 7, pts })]]));
    b.D.init(b.G, { custom: b.C, root: b.root });
    b.D.open();
    const verdict = b.D.preview(), st = b.D.state();
    assert.equal(st.design.name, name, "the player's own draft, not a random track");
    assert.deepEqual(plain(st.design.pts), plain(b.C.sanitize({ pts }, { draft: true }).pts));
    assert.equal(verdict.tr, null, "nothing is built for an over-long loop");
    assert.deepEqual(plain(verdict.issues.map((i) => [i.code, i.level])), [["length", "red"]], "CHECKS says why");
    b.D.close();
    assert.equal(JSON.parse(b.disk.get("apex26.customTrackDraft")).name, name, "closing keeps it on disk");
  }
});

test("MY CIRCUITS and HOW TO hide every action on the draft behind BACK TO DRAFT (#15803, #15958)", () => {
  const b = bootScreen(); openGreen(b);
  const foot = b.root.querySelector(".td-foot"), one = (label) => chipsIn(foot, label)[0];
  const all = ["SAVE", "RACE", "TIME TRIAL", "SHARE", "CARD", "EXPORT"];
  const shown = () => [...all, "IMPORT", "BACK TO DRAFT"].filter((label) => !one(label).hidden);
  assert.deepEqual(shown(), [...all, "IMPORT"]);
  const saved = b.D.save(); b.D.randomise(11); b.D.preview();
  const draft = plain(b.D.state().design);
  for (const pane of ["library", "howto"]) {
    b.D.showPane(pane);
    assert.deepEqual(shown(), ["IMPORT", "BACK TO DRAFT"], pane);
    one("BACK TO DRAFT").click();
    assert.equal(b.root.dataset.pane, "design");
    assert.deepEqual(shown(), [...all, "IMPORT"], pane + ": the draft's actions are back");
  }
  assert.deepEqual(plain(b.D.state().design), draft, "the draft is untouched");
  assert.equal(b.C.list().length, 1, "and nothing was saved"); assert.deepEqual(b.clicks, []);
  // A card's own RACE starts the circuit on the card, not the hidden draft.
  b.D.showPane("library"); chipsIn(panes(b)[1], "RACE")[0].click();
  assert.equal(b.Tracks.LIST[b.G.trackIdx].id, saved.id); assert.deepEqual(b.clicks, ["mb-race"]);
});

const draftCard = (b) => walk(b.root).find((e) => e.dataset && e.dataset.role === "draft-warning");
test("a draft storage refuses is reported, held once at close, and RETRY clears it (#15804)", () => {
  const b = bootPersistedScreen();
  b.D.init(b.G, { custom: b.C, root: b.root });
  b.D.open({ design: design() }); b.D.preview(); b.flushDraft();
  assert.ok(!draftCard(b), "no warning while the draft is stored");
  const before = b.disk.get("apex26.customTrackDraft"), door = b.dom.byId("td-close");

  b.blockWrites(true);
  b.D.setWidth(6);
  door.click();   // before the autosave ran: the refusal is first met here
  assert.equal(b.D.isOpen(), true, "the first close holds, so the work can be exported");
  const card = draftCard(b);
  assert.equal(msgText(b), "Draft NOT saved — EXPORT it or RETRY. Close again to leave without saving");
  assert.deepEqual(chipsIn(card).map((c) => c.textContent), ["EXPORT", "RETRY"]);
  assert.equal(b.dom.document.activeElement, chipsIn(card, "RETRY")[0]);
  assert.equal(b.disk.get("apex26.customTrackDraft"), before);
  chipsIn(card, "RETRY")[0].click();
  assert.equal(msgText(b), "Storage still refuses the draft — EXPORT it to keep it"); assert.equal(draftCard(b), card);

  door.click();
  assert.equal(b.D.isOpen(), false, "the second close leaves");
  b.D.open();
  assert.equal(b.D.state().design.baseHW, 6, "the visit keeps the work"); assert.ok(draftCard(b), "and the warning");
  b.blockWrites(false);
  chipsIn(draftCard(b), "RETRY")[0].click();
  assert.equal(msgText(b), "This design is saved"); assert.ok(!draftCard(b));
  assert.equal(JSON.parse(b.disk.get("apex26.customTrackDraft")).baseHW, 6, "on disk for the next page");
  door.click(); assert.equal(b.D.isOpen(), false, "a stored draft closes at once");
});

test("the draft warning exports a red design IMPORT can read back, and says so when it cannot (#15804)", async () => {
  const b = bootPersistedScreen(), files = [];
  b.ctx.Blob = Blob;
  b.ctx.NativeDownload = { viable: () => true, saveBlob: async (blob, name) => { files.push([JSON.parse(await blob.text()), name]); } };
  b.D.init(b.G, { custom: b.C, root: b.root });
  b.blockWrites(true);
  const press = async () => {
    const n = files.length;
    b.dom.byId("td-close").click();
    chipsIn(draftCard(b), "EXPORT")[0].click();
    const until = Date.now() + 2000;
    while (files.length < n + 1) {
      if (Date.now() >= until) assert.fail("EXPORT did not add a file within 2 s");
      await new Promise((r) => setTimeout(r, 15));
    }
  };
  b.D.open({ design: design({ name: "RED", pts: ellipse(36, 1600, 1100) }) });
  assert.equal(b.D.preview().ok, false, "over 7 km: red, and the normal EXPORT refuses it");
  assert.equal(await b.D.exportEnvelope(), null);
  await press();
  assert.deepEqual(files.map(([env, name]) => [env.design.name, name]), [["RED", "apex26-track-red.apextrack.json"]]);
  const pts = plain(b.D.state().design.pts);
  b.D.randomise(5); assert.equal(await b.D.loadFrom(JSON.stringify(files[0][0])), true);
  assert.deepEqual(plain(b.D.state().design.pts), pts, "the file brings the work back");
  b.D.load(design({ pts: ellipse(36, 4000, 3200) }), "import"); b.D.preview();
  chipsIn(draftCard(b), "EXPORT")[0].click();
  const refused = "IMPORT could not read this design back — fix the red issues, then EXPORT";
  const refuseUntil = Date.now() + 2000;
  while (msgText(b) !== refused) {
    if (Date.now() >= refuseUntil) break;
    await new Promise((r) => setTimeout(r, 15));
  }
  assert.equal(files.length, 1);
  assert.equal(msgText(b), "IMPORT could not read this design back — fix the red issues, then EXPORT");
  b.D.close();
});

test("the autosave warns by itself; a replaced or recovered draft is never called kept when storage refused it (#15804)", () => {
  const b = bootPersistedScreen();
  b.D.init(b.G, { custom: b.C, root: b.root });
  b.D.open({ design: design({ name: "FIRST" }) }); b.D.preview(); b.flushDraft();
  assert.equal(b.C.setDraftPrev(plain(b.D.state().design)), true, "a durable write says so");
  b.blockWrites(true);
  b.D.setWidth(6); b.flushDraft();
  assert.equal(msgText(b), "Draft NOT saved — storage refused it. It lasts this visit only"); assert.ok(draftCard(b));
  assert.equal(b.C.setDraft(plain(b.D.state().design)), false); assert.equal(b.C.setDraftPrev(plain(b.D.state().design)), false);
  b.D.open({ design: design({ name: "SHARED", baseHW: 5.5 }), shared: true });
  const kept = " · UNDO brings back the design you had, this visit only (storage refused the copy)";
  assert.equal(msgText(b), "Shared circuit loaded — SAVE to keep it in MY CIRCUITS" + kept);
  b.D.showPane("library"); chipsIn(b.root, "RECOVER PREVIOUS DRAFT")[0].click();
  assert.equal(msgText(b), "Previous draft recovered for this visit only — storage refused it" + kept);
  assert.equal(b.root.querySelector(".td-msg").dataset.warn, "1");
  b.D.close();
});

test("a design safe in MY CIRCUITS: a refused draft copy is told at SAVE, without the lost-work card (#15804, #15958)", () => {
  const b = bootScreen(); openGreen(b);
  const custom = Object.assign({}, b.C, { setDraft: () => false });
  b.D.init(b.G, { custom, root: b.root });
  assert.equal(b.D.save().ok, true);
  assert.equal(msgText(b), "Saved to MY CIRCUITS. Storage refused the draft copy: after a reload, open it from MY CIRCUITS, not the older draft");
  assert.equal(b.root.querySelector(".td-msg").dataset.warn, "1");
  assert.ok(!draftCard(b)); custom.setDraft = b.C.setDraft;
  assert.equal(b.D.save().ok, true); assert.equal(msgText(b), "Saved to MY CIRCUITS", "a stored copy says no more");
  custom.setDraft = () => false;
  chipsIn(b.root.querySelector(".td-foot"), "RACE")[0].click(); assert.equal(b.D.isOpen(), false, "RACE leaves at once");
  b.D.open(); assert.ok(msgText(b).startsWith("Saved to MY CIRCUITS. Storage refused the draft copy"), "so the next visit says it");
  b.D.setWidth(5.5); b.D.preview(); b.dom.byId("td-close").click();
  assert.ok(draftCard(b), "an edit after the save is unsaved work"); assert.equal(b.D.isOpen(), true);
  b.D.close();
});

test("the label question names a country-only difference, and Escape keeps the saved label (#15784)", () => {
  const b = bootScreen(); openGreen(b); b.D.setName("MY RING");
  const mine = b.D.save();
  const shared = Object.assign(b.C.sanitize(b.D.state().design), { country: "Italy" });
  const ask = () => b.dom.document.body.children.find((n) => n.id === "td-label-ask");
  b.D.open({ design: shared, shared: true }); b.D.preview();
  assert.equal(b.D.save().reason, "ask");
  const lines = ask().querySelector(".sheet-body").children.map((p) => p.textContent);
  assert.deepEqual(lines, ["MY CIRCUITS already has this exact track shape under a different country. The track does not change — pick the label to keep.",
    "SAVED LABEL: MY RING · no country", "NEW LABEL: MY RING · Italy"]);
  ask().dispatchEvent({ type: "cancel" });
  assert.equal(ask(), undefined); assert.equal(b.C.get(mine.id).country || "", "");
  b.D.open({ design: b.C.get(mine.id), shared: true }); b.D.preview();
  assert.equal(b.D.save().ok, true, "the same label asks nothing"); assert.equal(ask(), undefined);
});

test("DELETE POINT 0 and a stamp over the start line keep every surviving point's own height (13-F2)", () => {
  const b = bootScreen();
  const green = openGreen(b);
  assert.equal(b.D.applyElevPreset("hilly"), true);
  const d0 = plain(b.D.state().design);
  assert.ok(d0.heights.filter(Boolean).length > 10, "the hilly preset left real heights to misalign");
  const key = (p) => p[0] + "," + p[1];
  const bad = (before, after) => {
    const m = new Map(before.pts.map((p, i) => [key(p), before.heights[i]]));
    return after.pts.filter((p, i) => m.has(key(p)) && m.get(key(p)) !== after.heights[i]).length;
  };
  assert.equal(b.D.deletePoint(0), true);
  const d1 = plain(b.D.state().design);
  assert.notDeepEqual(d1.pts[0], d0.pts[0], "the start point itself was deleted");
  assert.equal(bad(d0, d1), 0, "DELETE POINT 0: no survivor carries its neighbour's height");
  b.D.undo();
  const N = b.D.state().design.pts.length, before = plain(b.D.state().design);
  b.D.setTool("corner");
  assert.equal(b.D.applyStamp(N - 2, 2, "corner"), true, "a stamp whose span wraps the start line");
  const after = plain(b.D.state().design);
  assert.ok(after.pts.filter((p) => before.pts.some((q) => key(q) === key(p))).length > 20, "plenty of shared points to check");
  assert.equal(bad(before, after), 0, "wrapping stamp: heights stay keyed to their points");
  assert.equal(green.pts.length > 0, true);
});

// ── bug-hunt 2 H8 / H9: a new loop is judged AND committed on a clean base ──
/** The previous design's fraction-keyed edits, a wide road and two props: all of it belongs to the OLD loop. */
function hillyBase(b) {
  const d = openGreen(b);
  b.D.load(Object.assign(d, plain(ZONES), { baseHW: 8 }));
  b.D.setNodeHeight(3, 9);
  b.D.cyclePoint(1); b.D.placeProp("stand");
  assert.ok(b.D.state().design.props.length >= 1 && b.D.state().design.hwZones.length === 1, "the base carries the old loop's edits");
  b.D.preview();   // settle the debounced preview: the spy must see candidates only
}
/** Every design TrackValidate.check is asked about, recorded (the screen reads the global at call time). */
function spyCheck(b) {
  const seen = [], orig = b.ctx.TrackValidate;
  b.ctx.TrackValidate = Object.assign({}, orig, { check: (d) => { seen.push(plain({ baseHW: d.baseHW, hwZones: d.hwZones, bankZones: d.bankZones, elevations: d.elevations, bridges: d.bridges, heights: d.heights, props: d.props })); return orig.check(d); } });
  return seen;
}
const CLEAN = (s) => Number.isFinite(s.baseHW) && ["hwZones", "bankZones", "elevations", "bridges"].every((k) => !s[k] || !s[k].length) && (!s.heights || s.heights.every((h) => h === 0)) && !s.props;

test("RANDOMISE judges candidates on a clean base: the same seed gives the same loop on a hilly and a flat base, and the fresh loop carries none of the old edits", () => {
  const flat = bootScreen(), hilly = bootScreen();
  openGreen(flat); hillyBase(hilly);
  const seenHilly = spyCheck(hilly);
  assert.equal(flat.D.randomise(11), true); assert.equal(hilly.D.randomise(11), true);
  assert.deepEqual(plain(hilly.D.state().design.pts), plain(flat.D.state().design.pts), "TRACK OF THE DAY: a seed means one loop, whatever the player had open");
  assert.ok(seenHilly.length >= 1 && seenHilly.every(CLEAN), "every candidate was judged flat: " + JSON.stringify(seenHilly.find((s) => !CLEAN(s))));
  const d = hilly.D.state().design;
  assert.deepEqual(plain([d.hwZones, d.bankZones, d.elevations, d.bridges, d.turns]), [[], [], [], [], []], "fraction-keyed edits of the old loop are gone");
  assert.equal(d.props, undefined); assert.ok(Number.isFinite(d.baseHW), "committed on the width it was judged on");
  assert.ok(d.heights.every((h) => h === 0));
});

test("DESIGNED, USE and MORE LIKE THIS judge on a clean base and USE commits a fresh loop; DRAW and START FROM clear the old loop's edits", async () => {
  const flat = bootScreen(), hilly = bootScreen();
  openGreen(flat); hillyBase(hilly);
  const seen = spyCheck(hilly);
  assert.equal(await flat.D.designed("FAST", 21), true); assert.equal(await hilly.D.designed("FAST", 21), true);
  assert.deepEqual(plain(hilly.D.state().candidates), plain(flat.D.state().candidates), "the same seeds give the same cards on either base");
  assert.ok(seen.length >= 16 && seen.every(CLEAN), "designed(): every check was on the clean base: " + seen.length + " " + JSON.stringify(seen.find((s) => !CLEAN(s))));
  seen.length = 0;
  assert.equal(await hilly.D.moreLikeThis(0), true);
  assert.ok(seen.length >= 1 && seen.every(CLEAN), "moreLikeThis(): every check was on the clean base");
  assert.equal(hilly.D.useCandidate(0), true);
  let d = hilly.D.state().design;
  assert.deepEqual(plain([d.hwZones, d.bankZones, d.elevations, d.bridges, d.turns]), [[], [], [], [], []]);
  assert.equal(d.props, undefined); assert.ok(Number.isFinite(d.baseHW));
  // START FROM keeps nothing of the old loop either (props were the one it kept).
  hillyBase(hilly);
  assert.equal(hilly.D.startFrom("monza"), true);
  d = hilly.D.state().design;
  assert.equal(d.props, undefined, "START FROM clears the old loop's props");
  assert.deepEqual(plain([d.hwZones, d.bankZones, d.elevations, d.bridges]), [[], [], [], []]);
  // DRAW
  hillyBase(hilly);
  const path = [];
  for (let i = 0; i < 160; i++) { const t = i / 160 * Math.PI * 2; path.push([Math.cos(t) * 700, Math.sin(t) * 420 + 60 * Math.sin(3 * t)]); }
  assert.equal(hilly.D.freehand(path), true);
  d = hilly.D.state().design;
  assert.deepEqual(plain([d.hwZones, d.bankZones, d.elevations, d.bridges, d.turns]), [[], [], [], [], []], "DRAW clears the old loop's zones and bridges");
  assert.equal(d.props, undefined);
});

test("export uses one snapshot while edits and replacements continue", async () => {
  const b = bootScreen(); b.D.init(b.G, { custom: b.C, root: b.root });
  b.D.load(design({ name: "BEFORE" }));
  let finish; let encoded;
  const encode = b.ctx.TrackCodec.encode;
  b.ctx.TrackCodec = { ...b.ctx.TrackCodec, encode: (item) => { encoded = plain(item); return new Promise((resolve) => { finish = resolve; }); } };
  const pending = b.D.exportEnvelope();
  b.D.setName("AFTER"); b.D.load(design({ name: "REPLACEMENT", pts: ellipse(400, 250) }));
  finish(await encode(encoded));
  const env = await pending;
  assert.equal(env.design.name, "BEFORE");
  assert.deepEqual(plain(env.design.pts), encoded.pts);
  const back = await b.CD.decode(env.code);
  assert.deepEqual(plain(back.design.pts), encoded.pts);
  assert.equal(back.design.name, env.design.name);
  b.D.close();
});

test("hidden-page lifecycle flushes a pending draft before its debounce", () => {
  const b = bootScreen(); b.D.init(b.G, { custom: b.C, root: b.root });
  b.D.load(design()); b.D.setName("LAST EDIT");
  let flushes = 0; b.ctx.GameStore.store.mirrorFlush = () => { flushes++; };
  b.dom.document.visibilityState = "hidden";
  b.dom.document.dispatchEvent({ type: "visibilitychange" });
  assert.equal(b.C.draft().name, "LAST EDIT"); assert.equal(flushes, 1);
  b.dom.document.dispatchEvent({ type: "visibilitychange" }); assert.equal(flushes, 1);
  b.D.close();
});

test("newer imports and manual edits supersede pending decodes", async () => {
  const b = bootScreen(); b.D.init(b.G, { custom: b.C, root: b.root }); b.D.load(design());
  const completions = new Map();
  b.ctx.TrackCodec = { ...b.ctx.TrackCodec, decode: (code) => new Promise((resolve) => completions.set(code, resolve)) };
  const old = b.D.loadFrom("old"), latest = b.D.loadFrom("latest");
  completions.get("latest")({ ok: true, design: design({ name: "LATEST" }) }); assert.equal(await latest, true);
  completions.get("old")({ ok: false, reason: "old failure" }); assert.equal(await old, false);
  assert.equal(b.D.state().design.name, "LATEST");
  const edited = b.D.loadFrom("edited"); b.D.setName("MANUAL");
  completions.get("edited")({ ok: true, design: design({ name: "STALE" }) }); assert.equal(await edited, false);
  assert.equal(b.D.state().design.name, "MANUAL"); b.D.close();
});


const followupText = (node) => [node, ...walk(node)].map(e => e.textContent || "").join(" ");

test("designer tabs link panels and use one tab stop with wrapping arrows, Home and End", () => {
  const b = bootScreen(); openGreen(b);
  const tabs = walk(b.root).filter(e => e.classList.contains("td-tab"));
  for(const t of tabs) {
    const panel = walk(b.root).find(e => e.id === t.getAttribute("aria-controls"));
    assert.ok(panel); assert.equal(panel.getAttribute("aria-labelledby"), t.id);
  }
  assert.deepEqual(tabs.map(t => t.tabIndex), [0,-1,-1]);
  const key = (t,k) => b.dom.dispatch(t,{type:"keydown",key:k,preventDefault(){}});
  key(tabs[0],"ArrowLeft"); assert.equal(b.dom.document.activeElement,tabs[2]);
  assert.deepEqual(tabs.map(t => t.tabIndex), [-1,-1,0]);
  key(tabs[2],"Home"); assert.equal(b.dom.document.activeElement,tabs[0]);
  key(tabs[0],"End"); assert.equal(b.dom.document.activeElement,tabs[2]);
  key(tabs[2],"ArrowRight"); assert.equal(b.dom.document.activeElement,tabs[0]);
  key(tabs[0],"ArrowDown"); assert.equal(b.dom.document.activeElement,tabs[1]);
  key(tabs[1],"ArrowUp"); assert.equal(b.dom.document.activeElement,tabs[0]);
  b.dom.dispatch(tabs[0], { type: "keydown", key: "ArrowLeft", altKey: true, preventDefault() { assert.fail("swallowed Alt+Left, the browser's Back"); } });
  assert.equal(b.dom.document.activeElement, tabs[0]);
  tabs[1].click(); assert.deepEqual(tabs.map(t => t.tabIndex), [-1,0,-1]);
  b.D.close();
});

test("compact workspace selector reflects tabs and modes without changing the draft", () => {
  const b = bootScreen(); openGreen(b);
  const label = walk(b.root).find((e) => e.classList.contains("td-workspace-picker"));
  const select = label.children.find((e) => e.tagName === "SELECT");
  assert.deepEqual(Array.from(select.children, (option) => option.value), ["design", "library", "howto"]);
  assert.equal(select.value, "design");
  const before = plain(b.D.state().design);
  b.D.setMode("elevation");
  select.value = "library";
  b.dom.dispatch(select, { type: "change" });
  assert.equal(b.root.dataset.pane, "library");
  select.value = "design";
  b.dom.dispatch(select, { type: "change" });
  assert.equal(b.root.dataset.pane, "design");
  assert.equal(b.D.state().mode, "elevation");
  b.D.showPane("howto");
  assert.equal(select.value, "howto");
  assert.deepEqual(plain(b.D.state().design), before);
  b.D.close();
});

test("imported clearance and copy/move destination labels match effective placement", () => {
  const b = bootScreen(), d = openGreen(b); d.props = [{kind:"stand",s:0.2,side:1,gap:0}]; b.D.load(d); b.D.setMode("scenery");
  const list = walk(b.root).find(e=>e.dataset.role==="object-list"); assert.match(followupText(list),/14 m \(stored 0 m\)/);
  b.root.querySelector('[aria-label="Edit placed stand 1"]').click();
  const move = chipsIn(b.root,"MOVE · SELECT DESTINATION")[0], copy = chipsIn(b.root,"COPY · SELECT DESTINATION")[0];
  assert.equal(move.disabled,true); assert.equal(copy.disabled,true); const u=b.D.state().undo;
  assert.equal(b.D.copyPropAt(0),false); assert.equal(b.D.state().undo,u);
  b.D.selectRange(3); assert.equal(move.textContent,"MOVE TO POINT 4"); assert.equal(copy.getAttribute("aria-label"),"COPY TO POINT 4");
  assert.equal(move.disabled,false); assert.equal(copy.disabled,false); b.D.close();
});

test("recipe preview/cancel preserve history; whole mixed recipe applies and undoes once", () => {
  const b = bootScreen(); const d = openGreen(b); b.D.setMode("scenery"); b.D.selectRange(3,8);
  const u = b.D.state().undo; chipsIn(b.root,"PREVIEW MARSHAL + CAMERA")[0].click();
  assert.equal(b.D.state().undo,u); assert.deepEqual(plain(b.D.state().design),d);
  assert.match(followupText(walk(b.root).find(e=>e.dataset.role==="scenery-recipes")),/2 objects/);
  chipsIn(b.root,"CANCEL RECIPE")[0].click(); assert.equal(b.D.state().undo,u);
  chipsIn(b.root,"PREVIEW MARSHAL + CAMERA")[0].click(); chipsIn(b.root,"APPLY RECIPE")[0].click();
  assert.deepEqual(plain(b.D.state().design.props.map(p=>p.kind)),["marshal","camera"]); assert.equal(b.D.state().undo,u+1);
  b.D.undo(); assert.deepEqual(plain(b.D.state().design),d);
  b.D.selectRange(3,8); chipsIn(b.root,"PREVIEW HEDGE SECTION")[0].click(); chipsIn(b.root,"APPLY RECIPE")[0].click();
  assert.equal(b.D.state().design.props.length,3); assert.equal(b.D.state().undo,u+1); b.D.undo(); b.D.close();
});

test("repair comparison cancels without edits and refuses a changed base before apply", () => {
  const b=bootScreen(); let green;
  b.ctx.TrackFixes={canFix:it=>it.code==="length",apply:d=>({design:{...d,pts:green.pts},msg:"length"}),fixAll:()=>null};
  green=shortLoop(b); const d=plain(b.D.state().design),u=b.D.state().undo;
  const preview=()=>chipsIn(b.root.querySelector('[aria-label="Design checks"]'),"FIX")[0].click();
  preview(); const panel=walk(b.root).find(e=>e.dataset.role==="repair-preview");
  assert.equal(panel.hidden,false); assert.match(followupText(panel),/CURRENT · BLOCKED/); assert.match(followupText(panel),/PROPOSED · PASS/);
  chipsIn(b.root,"CANCEL REPAIR")[0].click(); assert.deepEqual(plain(b.D.state().design),d); assert.equal(b.D.state().undo,u);
  preview(); b.D.setName("Changed"); chipsIn(b.root,"APPLY REPAIR")[0].click();
  assert.equal(b.D.state().undo,u); assert.equal(b.D.state().design.name,"CHANGED"); assert.match(followupText(panel),/Design changed/); b.D.close();
});

test("Spa corner memory cards highlight three apexes and reveal labels without authoring edits", () => {
  const b=bootScreen(); const d=openGreen(b),u=b.D.state().undo,sel=b.D.state().sel;
  chipsIn(b.root,"SPA CORNER MEMORY")[0].click(); const panel=walk(b.root).find(e=>e.dataset.role==="corner-memory");
  assert.equal(walk(panel).filter(e=>e.tagName==="CANVAS").length,3);
  assert.match(followupText(panel),/T1/); chipsIn(panel,"HIDE LABEL")[0].click();
  assert.match(followupText(panel),/Recall this turn/); chipsIn(panel,"REVEAL LABEL")[0].click(); assert.match(followupText(panel),/T1/);
  assert.deepEqual(plain(b.D.state().design),d); assert.equal(b.D.state().undo,u); assert.equal(b.D.state().sel,sel); b.D.close();
});

test("Spa corner memory hydrates a metadata-only Spa before building its cards", async () => {
  const b = bootScreen(); openGreen(b); const { calls } = metaOnlyLIST(b);
  chipsIn(b.root, "SPA CORNER MEMORY")[0].click(); const panel = walk(b.root).find(e => e.dataset.role === "corner-memory");
  for (let i = 0; i < 20 && !walk(panel).some(e => e.tagName === "CANVAS"); i++) await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(calls, [b.Tracks.LIST.findIndex((d) => d.id === "spa")], "only Spa loads");
  assert.equal(walk(panel).filter(e => e.tagName === "CANVAS").length, 3);
  // A throw on the last card would leave three canvases AND the failure hint: the hint must still be the intro.
  const hints = walk(panel).filter((e) => e.classList.contains("td-hint")).map((e) => e.textContent);
  assert.equal(hints.filter((t) => t.startsWith("Read-only Spa pilot")).length, 1, "the intro hint, not the failure hint: " + hints.join(" | "));
  b.D.close();
});


test("CARD keeps its outline facts name link and native title on one pre-compression snapshot", async () => {
  const b = bootScreen(); openGreen(b, 11);
  const texts = [], canvases = []; recordingCanvas(b, texts, canvases);
  const original = plain(b.D.state().design), encoded = b.ctx.TrackCodec.encode;
  let release, started;
  b.ctx.TrackCodec = { ...b.ctx.TrackCodec, encode: (d) => { started = plain(d); return new Promise((resolve) => { release = async () => resolve(await encoded(d)); }); } };
  const pending = b.D.cardCanvas();
  b.D.setName("Changed after click"); b.D.setTheme("oasis"); b.D.preview();
  assert.ok(release); await release(); const card = await pending;
  assert.equal(card.title, original.name); assert.ok(texts.includes(original.name)); assert.ok(!texts.includes("CHANGED AFTER CLICK"));
  assert.match(card.name, new RegExp(original.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")));
  const decoded = await b.ctx.TrackCodec.decode(b.ctx.TrackCodec.fromHash(card.url.slice(card.url.indexOf("#"))));
  assert.equal(decoded.design.name, original.name); assert.equal(decoded.design.theme, original.theme);
  assert.deepEqual(started, original);
  b.D.close();
});

test("library review is cancellable mid-preflight and on close, and stale approval never writes", async () => {
  const b = bootScreen(); openGreen(b); const draft = plain(b.D.state().design);
  const env = { format: b.C.COLLECTION_FORMAT, v: 1, items: [draft, { ...draft, seed: 19 }] };
  const pending = b.D.loadCollection(env); b.D.cancelLibraryImport(true);
  assert.equal(await pending, false); assert.equal(b.C.list().length, 0);
  assert.equal(await b.D.loadCollection(env), true);
  assert.equal(b.C.list().length, 0, "review makes no write");
  b.C.upsert({ ...draft, seed: 21 });
  assert.equal(b.D.commitLibraryImport(), false); assert.match(msgText(b), /changed.*Nothing imported/);
  assert.equal(b.C.list().length, 1);
  const closing = b.D.loadCollection(env); b.D.close();
  assert.equal(await closing, false); assert.equal(b.C.list().length, 1);
});


test("native CARD share title remains captured when the design changes during PNG encoding", async () => {
  const b = bootScreen(); openGreen(b); const name = b.D.state().design.name;
  const create = b.dom.document.createElement; let finishPng;
  b.dom.document.createElement = (tag) => {
    const e = create(tag);
    if (tag === "canvas") e.toBlob = (done) => { finishPng = () => done(new Blob(["PNG"], { type: "image/png" })); };
    return e;
  };
  b.ctx.File = File; let shared;
  b.ctx.navigator = { canShare: () => true, share: async (d) => { shared = d; } };
  const pending = b.D.shareCard();
  for (let i = 0; i < 40 && !finishPng; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(typeof finishPng, "function");
  b.D.setName("Different after PNG"); finishPng();
  assert.equal(await pending, true); assert.equal(shared.title, name);
  assert.equal((await b.CD.decode(b.CD.fromHash(shared.text.slice(shared.text.indexOf("#"))))).design.name, name);
  b.D.close();
});


test("CARD from a closed visit cannot share its PNG or release the reopened visit's pending card", async () => {
  const b = bootScreen(); openGreen(b); b.ctx.File = File;
  const create = b.dom.document.createElement, shared = [];
  let onPng;
  b.dom.document.createElement = tag => {
    const el = create(tag);
    if (tag === "canvas") el.toBlob = done => onPng(() => done(new Blob(["png"], { type: "image/png" })));
    return el;
  };
  b.ctx.navigator = { canShare: () => true, share: async data => { shared.push(data.title); } };
  const oldPng = new Promise(resolve => { onPng = resolve; });
  const old = b.D.shareCard(), finishOld = await oldPng;
  b.D.close(); b.D.open(); b.D.setName("Next visit");
  const newPng = new Promise(resolve => { onPng = resolve; });
  const newer = b.D.shareCard(), finishNew = await newPng;
  finishOld(); assert.equal(await old, false); assert.deepEqual(shared, []);
  assert.equal(await b.D.shareCard(), false, "older completion keeps the current card busy");
  finishNew(); assert.equal(await newer, true); assert.deepEqual(shared, [b.D.state().design.name]);
  b.D.close();
});

for (const outcome of ["resolve", "reject"]) {
  test(`CARD native share ${outcome} after close leaves the next visit alone`, async () => {
    const b = bootScreen(); openGreen(b); recordingCanvas(b, [], []); b.ctx.File = File;
    let onShare, saves = 0;
    const entered = new Promise(resolve => { onShare = resolve; });
    b.ctx.navigator = { canShare: () => true, share: () => new Promise((resolve, reject) => onShare({ resolve, reject })) };
    b.ctx.NativeDownload = { viable: () => true, saveBlob: async () => { saves++; } };
    const old = b.D.shareCard(), finish = await entered;
    b.D.close(); b.D.open(); const message = msgText(b);
    finish[outcome](new Error("share unavailable"));
    assert.equal(await old, false); assert.equal(saves, 0);
    assert.equal(msgText(b), message);
    b.D.close();
  });
}

test("close cancels pending single-file and decoded imports without blocking a new closed API load", async () => {
  for (const path of ["file","decode"]) {
    const b=bootScreen();b.D.init(b.G,{custom:b.C,root:b.root});b.D.open();b.D.load(design({name:"ORIGINAL"}));
    let finish;const gate=new Promise(resolve=>{finish=resolve;});let pending;
    if(path==="file")pending=b.D.importFile({size:100,text:()=>gate});
    else {b.ctx.TrackCodec={...b.ctx.TrackCodec,decode:()=>gate};pending=b.D.loadFrom("held-code");}
    b.D.close();const before=JSON.stringify(b.D.state().design),draft=JSON.stringify(b.C.draft());
    finish(path==="file"?JSON.stringify({format:"apex26.track",v:1,design:design({name:"LATE"})}):{ok:true,design:design({name:"LATE"})});
    assert.equal(await pending,false,path+" loses ownership on close");
    assert.equal(JSON.stringify(b.D.state().design),before);assert.equal(JSON.stringify(b.C.draft()),draft);assert.equal(b.D.isOpen(),false);
    assert.equal(await b.D.loadFrom(JSON.stringify({format:"apex26.track",v:1,design:design({name:"EXPLICIT CLOSED"})})),true,"a new intentional closed API import remains supported");
    assert.equal(b.D.state().design.name,"EXPLICIT CLOSED");assert.equal(b.D.isOpen(),false);
  }
});

test("mode workspaces show only their own controls and navigation never edits the circuit", () => {
  const b = bootScreen(); openGreen(b);
  const visible = (node) => { for (let n = node; n; n = n.parentNode) if (n.hidden) return false; return true; };
  const button = (text) => chipsIn(b.root, text)[0];
  const groups = {
    draw: button("RANDOMISE").parentNode,
    edit: button("REVERSE"),
    elevation: walk(b.root).find((e) => e.dataset.role === "bridges"),
    scenery: walk(b.root).find((e) => e.dataset.role === "scenery"),
    test: b.root.querySelector('[aria-label="Design checks"]').parentNode,
  };
  const before = b.D.state();
  for (const mode of ["draw", "edit", "elevation", "scenery", "test"]) {
    b.D.setMode(mode);
    for (const [owner, node] of Object.entries(groups)) assert.equal(visible(node), owner === mode, owner + " controls in " + mode);
    assert.equal(chipsIn(b.root.querySelector(".td-rail"), "TEST HERE").some(visible), mode === "test");
    assert.equal(visible(b.root.querySelector('[aria-label="Circuit name"]')), mode === "test");
    assert.equal(visible(button("SELECT END")), false, "RANGE replaces the duplicate selection chip");
    assert.equal(visible(button("UNDO")), true, "history stays shared");
  }
  assert.deepEqual(plain(b.D.state().design), plain(before.design));
  assert.equal(b.D.state().undo, before.undo);
});

test("authored road bridge adds, refuses overlap/unsafe inputs, edits, undoes and survives save/share", async () => {
  const b = bootScreen(); openGreen(b); b.D.setMode("elevation");
  const panel = walk(b.root).find((e) => e.dataset.role === "bridges");
  const add = walk(panel).find((e) => e.dataset.role === "add-bridge");
  const length = panel.querySelector('[aria-label="Bridge total span · m"]');
  const rise = panel.querySelector('[aria-label="Bridge rise · m"]');
  const list = walk(panel).find((e) => e.dataset.role === "bridge-list");
  const status = walk(panel).find((e) => e.dataset.role === "bridge-status");
  assert.equal(add.disabled, true);
  b.D.selectRange(10, -1);
  assert.equal(add.disabled, false);
  const before = b.D.state();
  rise.value = "30"; add.click();
  assert.match(status.textContent, /grade budget/);
  assert.equal(b.D.state().undo, before.undo, "invalid bridge creates no history entry");
  rise.value = "8"; add.click();
  const added = b.D.state();
  assert.equal(added.design.bridges.length, 1);
  assert.equal(added.undo, before.undo + 1);
  assert.equal(added.design.bridges[0].halfM, 160);
  const v = b.D.preview();
  const flat = b.V.build(Object.assign({}, added.design, { bridges: [] })).tr;
  assert.ok(v.tr.py.some((y, i) => y > flat.py[i] + 1), "native track build raises the actual road");
  add.click();
  assert.match(status.textContent, /overlap/);
  assert.equal(b.D.state().undo, added.undo);
  list.children[0].querySelector('[aria-label="Edit road bridge 1"]').click();
  length.value = "400"; rise.value = "9";
  walk(panel).find((e) => e.dataset.role === "apply-bridge").click();
  assert.equal(b.D.state().design.bridges[0].rise, 9);
  assert.equal(b.D.undo(), true);
  assert.equal(b.D.state().design.bridges[0].rise, 8);
  const stored = b.C.sanitize(b.D.state().design);
  const code = await b.CD.encode(stored), decoded = await b.CD.decode(code);
  assert.equal(decoded.ok, true);
  assert.deepEqual(plain(decoded.design.bridges), plain(stored.bridges));
  const saved = b.C.upsert(stored);
  assert.equal(saved.ok, true);
  assert.deepEqual(plain(b.C.list()[0].bridges), plain(stored.bridges));
  list.children[0].querySelector('[aria-label="Remove road bridge 1"]').click();
  assert.equal(b.D.state().design.bridges.length, 0);
  assert.equal(b.D.undo(), true);
  assert.equal(b.D.state().design.bridges.length, 1);
  b.D.close(); b.D.open();
  assert.equal(b.D.state().design.bridges.length, 1, "draft reopens with its bridge");
});

test("SHARE copies the newer circuit when its encode finishes first", async () => {
  const b = bootScreen(); openGreen(b);
  const finish = [], written = [];
  b.ctx.TrackCodec = { ...b.ctx.TrackCodec, encode: () => new Promise(resolve => finish.push(resolve)) };
  b.ctx.ApexClipboard = { write: async url => { written.push(url); return true; } };
  const old = b.D.share();
  b.D.setName("New circuit");
  const latest = b.D.share();
  finish[1]("new"); const url = await latest;
  finish[0]("old"); assert.equal(await old, null);
  assert.deepEqual(written, [b.CD.shareUrl("new")]);
  assert.equal(url, written[0]);
  assert.equal(b.root.querySelector('[aria-label="Share code or link"]').value, url);
  assert.equal(b.D.state().lastCode, "new");
  b.D.close();
});

for (const action of ["share", "shareCard"]) {
  test(`${action} from a replaced circuit leaves the imported design and its controls alone`, async () => {
    const b = bootScreen(); openGreen(b);
    const incoming = await b.CD.encode({ ...plain(b.D.state().design), name: "IMPORTED" });
    let finish, copies = 0, saves = 0;
    b.ctx.TrackCodec = { ...b.ctx.TrackCodec, encode: () => new Promise(resolve => { finish = resolve; }) };
    b.ctx.ApexClipboard = { write: async () => { copies++; return false; } };
    b.ctx.NativeDownload = { viable: () => true, saveBlob: async () => { saves++; } };
    recordingCanvas(b, [], []);
    const pending = b.D[action]();
    assert.equal(await b.D.loadFrom(incoming), true);
    assert.equal(b.D.state().design.name, "IMPORTED");
    const field = b.root.querySelector('[aria-label="Share code or link"]'), value = field.value;
    const focus = b.dom.document.activeElement, status = msgText(b);
    finish("old-code");
    assert.equal(await pending, action === "share" ? null : false);
    assert.equal(copies, 0); assert.equal(saves, 0);
    assert.equal(field.value, value); assert.equal(msgText(b), status);
    assert.ok(b.dom.document.activeElement === focus);
    assert.notEqual(b.D.state().lastCode, "old-code");
    b.D.close();
  });
}

test("undoing a document replacement withdraws the replaced circuit's pending SHARE", async () => {
  const b = bootScreen(); openGreen(b);
  const original = b.D.state().design.name;
  const incoming = await b.CD.encode({ ...plain(b.D.state().design), name: "IMPORTED" });
  assert.equal(await b.D.loadFrom(incoming), true);
  let finish, copied = false;
  b.ctx.TrackCodec = { ...b.ctx.TrackCodec, encode: () => new Promise(resolve => { finish = resolve; }) };
  b.ctx.ApexClipboard = { write: async () => { copied = true; return true; } };
  const pending = b.D.share();
  assert.equal(b.D.undo(), true); assert.equal(b.D.state().design.name, original);
  finish("imported-code");
  assert.equal(await pending, null); assert.equal(copied, false);
  b.D.close();
});

test("a refused import leaves the pending SHARE on its original circuit", async () => {
  const b = bootScreen(); openGreen(b);
  const copied = []; let finish;
  b.ctx.TrackCodec = { ...b.ctx.TrackCodec, encode: () => new Promise(resolve => { finish = resolve; }) };
  b.ctx.ApexClipboard = { write: async url => { copied.push(url); return true; } };
  const pending = b.D.share();
  assert.equal(await b.D.loadFrom("invalid"), false);
  finish("original");
  assert.equal(await pending, b.CD.shareUrl("original"));
  assert.deepEqual(copied, [b.CD.shareUrl("original")]);
  b.D.close();
});

test("SHARE waits for an in-flight clipboard write and suppresses its fallback after reopening", async () => {
  const b = bootScreen(); openGreen(b);
  vm.runInContext(read("js/core/clipboard.js"), b.ctx, { filename: absSrc("js/core/clipboard.js") });
  const writes = [], pending = [];
  let copiedSelection = 0;
  b.dom.document.execCommand = () => { copiedSelection++; return true; };
  b.ctx.navigator = { clipboard: { writeText(url) {
    writes.push(url);
    return new Promise((resolve, reject) => pending.push({ resolve, reject }));
  } } };
  b.ctx.TrackCodec = { ...b.ctx.TrackCodec, encode: async item => item.name };
  const old = b.D.share();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(writes.length, 1);
  b.D.close(); b.D.open(); b.D.setName("New circuit"); b.D.showPane("library");
  const latest = b.D.share();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(writes.length, 1, "second native write waits for first to settle");
  pending[0].reject(new Error("permission denied"));
  assert.equal(await old, null);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(writes.length, 2);
  assert.equal(copiedSelection, 0, "old clipboard fallback never copies or takes focus");
  assert.equal(b.root.dataset.pane, "library");
  pending[1].resolve();
  assert.equal(await latest, writes[1]);
  assert.equal(msgText(b), "Share link copied");
  b.D.close();
});

test("share clipboard fallback opens the workspace containing its copy field", async () => {
  const b = bootScreen(); openGreen(b); b.D.setMode("scenery"); b.D.showPane("library");
  b.ctx.ApexClipboard = { write: async () => false };
  const url = await b.D.share();
  assert.ok(url && url.includes("#track="));
  assert.equal(b.D.state().mode, "test");
  const field = b.root.querySelector('[aria-label="Share code or link"]');
  assert.equal(field.value, url);
  assert.equal(field.parentNode.hidden, false);
  assert.equal(b.root.dataset.pane, "design");
  assert.equal(field.parentNode.open, true, "fallback expands the copy field's disclosure");
  assert.equal(b.dom.document.activeElement, field);
});


test("terrain library search filters without editing; landscapes place, undo and save", () => {
  const b = bootScreen(); openGreen(b); b.D.setMode("scenery");
  const by = (key, value) => walk(b.root).find((e) => e.dataset && e.dataset[key] === value);
  const search = b.root.querySelector('[aria-label="Find a scenery object"]'), undo = b.D.state().undo;
  by("objectCategory", "terrain").click();
  assert.equal(by("prop", "snowpeak").hidden, false); assert.equal(by("prop", "pond").hidden, true);
  search.value = "snowy"; b.dom.dispatch(search, { type: "input" });
  assert.equal(by("prop", "snowpeak").hidden, false); assert.equal(by("prop", "mountain").hidden, true);
  search.value = "no such scenery"; b.dom.dispatch(search, { type: "input" });
  assert.match(by("role", "object-results").textContent, /No objects found/);
  search.value = ""; b.dom.dispatch(search, { type: "input" });
  assert.equal(b.D.state().undo, undo);
  by("prop", "snowpeak").click(); b.D.selectRange(0); b.D.placeProp();
  assert.equal(b.D.state().design.props[0].kind, "snowpeak");
  const saved = b.D.save(); assert.equal(saved.ok, true); assert.equal(b.C.get(saved.id).props[0].kind, "snowpeak");
  b.D.undo(); assert.equal(b.D.state().design.props, undefined);
  for (const theme of ["fjord", "badlands", "redwood"]) { by("theme", theme).click(); assert.equal(b.D.state().design.theme, theme); }
  b.D.close();
});

// Deploy red b852807e (Pages run 42337166562): at 844x390 the foot re-seats under the rail
// on the resize that follows the open; moving the foot moved the SHARE & FILES summary
// Playwright had just focused, the platform dropped focus on <body>, and the Enter then
// seeded MenuNav's landing (the pressed EDIT chip) instead of opening the menu.
test("re-seating the foot on a short-landscape resize keeps focus on the control that had it", () => {
  const b = bootScreen();
  const { document } = b.dom;
  b.ctx.getComputedStyle = () => ({ getPropertyValue: () => "" });
  b.ctx.innerWidth = 1280; b.ctx.innerHeight = 720;
  b.D.open();
  // What the mini DOM does not do and the platform does: a focused node that moves
  // between parents loses focus to <body>. (Element identity is asserted with ===:
  // assert.equal's diff of two mini-DOM trees is what OOM-killed the runner.)
  for (const host of [b.root, b.root.querySelector(".td-body")]) {
    const append = host.appendChild;
    host.appendChild = (c) => { const had = document.activeElement; const r = append(c); if (had && c.contains(had)) document.activeElement = document.body; return r; };
  }
  const foot = b.root.querySelector(".td-foot"), menu = walk(b.root).find((e) => e.dataset.role === "file-menu"), summary = menu && menu.children[0];
  assert.ok(foot && summary, "the foot and its SHARE & FILES summary exist");
  assert.equal(b.root.dataset.foot, "out", "a landscape desktop keeps the foot under the body");
  summary.focus();
  b.ctx.innerWidth = 844; b.ctx.innerHeight = 390;
  b.fire("resize");
  assert.equal(b.root.dataset.foot, "in", "844x390 seats the foot inside the body");
  assert.ok(foot.parentNode === b.root.querySelector(".td-body"), "the foot moved under the rail");
  assert.ok(document.activeElement === summary, "the summary keeps focus across the move");
  // ...and back out again on the way to portrait, still without dropping it.
  b.ctx.innerWidth = 390; b.ctx.innerHeight = 844;
  b.fire("resize");
  assert.equal(b.root.dataset.foot, "out");
  assert.ok(document.activeElement === summary, "the summary keeps focus when the foot returns to the dialog");
  // Nothing focused inside the foot: the re-seat touches focus nowhere else.
  const draw = walk(b.root).find((e) => e.dataset.role === "mode-bar").querySelector("button");
  draw.focus();
  b.ctx.innerWidth = 844; b.ctx.innerHeight = 390;
  b.fire("resize");
  assert.equal(b.root.dataset.foot, "in");
  assert.ok(document.activeElement === draw, "focus outside the foot is left alone");
});

test("#16042: a small UI SIZE still seats the foot on a sideways phone", () => {
  const b = bootScreen();
  b.ctx.getComputedStyle = () => ({ getPropertyValue: () => "" });
  b.ctx.UiScale = { ...b.ctx.UiScale, current: () => 0.525 };   // 393 / 0.525 = 749 effective px: past the 600 line
  b.ctx.innerWidth = 852; b.ctx.innerHeight = 393;
  b.D.open();
  assert.equal(b.root.dataset.foot, "in", "the glass is short whatever the zoom");
  b.ctx.innerWidth = 1440; b.ctx.innerHeight = 900; b.fire("resize");
  assert.equal(b.root.dataset.foot, "out", "a desktop keeps the foot under the body");
  b.D.close();
});

// #5947 A: a circuit's id is a hash of its SHAPE, so saving a friend's shared copy of your own layout used to
// replace your name and country without a word. SAVE now asks first, showing both labels (#15784).
test("saving a shared copy of a circuit you already have asks first: KEEP SAVED LABEL / USE NEW LABEL (#5947, #15784)", () => {
  const b = bootScreen();
  openGreen(b);
  b.D.setName("MY RING");
  const mine = b.D.save();
  assert.equal(mine.ok, true);
  const shared = Object.assign(b.C.sanitize(b.D.state().design), { name: "THEIR NAME", country: "Italy" });
  const ask = () => b.dom.document.body.children.find((n) => n.id === "td-label-ask");

  b.D.open({ design: shared, shared: true }); b.D.preview();
  const asked = b.D.save();
  assert.deepEqual([asked.ok, asked.reason], [false, "ask"], "the save waits for the answer");
  assert.equal(b.C.get(mine.id).name, "MY RING", "nothing is written before the answer");
  const dlg = ask();
  assert.ok(dlg, "the house modal opens over the designer");
  assert.equal(dlg.tagName.toLowerCase(), "dialog");
  assert.equal(dlg.className, "screen dim", "the house .screen sheet");
  assert.deepEqual(dlg.querySelector(".sheet-body").children.map((p) => p.textContent), [
    "MY CIRCUITS already has this exact track shape under a different name and country. The track does not change — pick the label to keep.",
    "SAVED LABEL: MY RING · no country", "NEW LABEL: THEIR NAME · Italy"], "both labels, and the shape is the same");
  assert.equal(dlg.getAttribute("aria-describedby"), dlg.querySelector(".sheet-body").children[0].id);
  const keep = dlg.querySelector("#td-label-keep"), theirs = dlg.querySelector("#td-label-theirs");
  assert.equal(keep.textContent, "KEEP SAVED LABEL"); assert.equal(theirs.textContent, "USE NEW LABEL");
  const window = {};
  vm.runInNewContext(read("js/ui/screen-regions.js"), { window }, { filename: absSrc("js/ui/screen-regions.js") });
  const target = window.ScreenRegions["td-label-ask"];
  const modal = ask();
  assert.equal(target.root, "#" + modal.id);
  for (const region of Object.values(target.regions)) assert.ok(modal.querySelector(region.selector), region.label);

  const floor = "max(var(--tap, 44px), calc(44px / var(--sheet-scale, var(--ui-scale, 1))))";
  for (const d of [keep, theirs]) assert.deepEqual([d.style.minHeight, d.style.minWidth], [floor, floor], "a 44 px painted tap floor");
  assert.equal(b.dom.document.activeElement, keep, "focus lands on the safe answer");
  keep.click();
  assert.equal(ask(), undefined, "the modal closes");
  assert.equal(b.C.get(mine.id).name, "MY RING", "KEEP SAVED LABEL keeps your name…");
  assert.equal(b.C.get(mine.id).country || "", "", "…and your country");
  assert.equal(b.D.state().design.name, "MY RING", "the designer shows the kept name");

  b.D.open({ design: shared, shared: true }); b.D.preview();
  assert.equal(b.D.save().reason, "ask");
  ask().querySelector("#td-label-theirs").click();
  assert.equal(b.C.get(mine.id).name, "THEIR NAME", "USE NEW LABEL takes their name…");
  assert.equal(b.C.get(mine.id).country, "Italy", "…and their country");
  assert.equal(b.C.list().length, 1, "still one circuit either way");

  // Your own circuit re-saved under a new name (opened from the library) is a rename, not a clash.
  b.D.open({ design: b.C.get(mine.id), originId: mine.id }); b.D.preview();
  b.D.setName("RENAMED");
  assert.equal(b.D.save().ok, true);
  assert.equal(ask(), undefined);
  assert.equal(b.C.get(mine.id).name, "RENAMED");
});

test("UNDO during a point drag keeps the undo: the release does not re-commit the stale drag copy (clean-room 66)", () => {
  const b = bootScreen();
  const d0 = openGreen(b);
  assert.ok(b.D.deletePoint(5), "a point deleted");
  const d1 = plain(b.D.state().design), u1 = b.D.state().undo;
  assert.equal(d1.pts.length, d0.pts.length - 1);
  // Point 10 on screen, through fit()'s view (the loop's box × 0.82 in 640 × 400).
  const xs = d1.pts.map((p) => p[0]), zs = d1.pts.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
  const sc = Math.min(640 / Math.max(60, x1 - x0), 400 / Math.max(60, z1 - z0)) * 0.82;
  const at = { clientX: (d1.pts[10][0] - (x0 + x1) / 2) * sc + 320, clientY: (d1.pts[10][1] - (z0 + z1) / 2) * sc + 200, pointerId: 4, pointerType: "mouse" };
  const canvas = b.root.querySelector("canvas");
  b.D.setTool("select");
  b.dom.dispatch(canvas, Object.assign({ type: "pointerdown" }, at));
  b.dom.dispatch(canvas, Object.assign({ type: "pointermove" }, at, { clientX: at.clientX + 30, clientY: at.clientY + 20 }));
  assert.ok(b.D.undo(), "UNDO mid-drag");
  b.dom.dispatch(canvas, Object.assign({ type: "pointerup" }, at, { clientX: at.clientX + 30, clientY: at.clientY + 20 }));
  const s = b.D.state();
  assert.equal(s.design.pts.length, d0.pts.length, "the deleted point is back after the release");
  assert.deepEqual(plain(s.design.pts), d0.pts, "the undone design stands: the drag copy was dropped");
  assert.equal(s.undo, u1 - 1, "the release pushed no new undo step");
  assert.equal(s.redo, 1, "redo survives the release");
});

test("CHECKS reads '1 WARNING' and '1 error' in the singular (clean-room 68)", () => {
  const b = bootScreen();
  openGreen(b);
  const find = (el) => { if (el.dataset && el.dataset.role === "checks-summary") return el; for (const c of el.children || []) { const r = find(c); if (r) return r; } return null; };
  const checks = find(b.root);
  assert.ok(checks, "the CHECKS summary chip");
  const V = b.ctx.TrackValidate;
  const as = (red, amber) => { b.ctx.TrackValidate = Object.assign({}, V, { check: (d) => Object.assign({}, V.check(d), { red, amber }) }); b.D.preview(); };
  try {
    as(0, 1);
    assert.equal(checks.textContent, "CHECKS · 1 WARNING");
    assert.equal(checks.getAttribute("aria-label"), "Review design checks: 0 errors, 1 warning");
    as(1, 2);
    assert.equal(checks.textContent, "CHECKS · 1 TO FIX");
    assert.equal(checks.getAttribute("aria-label"), "Review design checks: 1 error, 2 warnings");
    as(0, 3);
    assert.equal(checks.textContent, "CHECKS · 3 WARNINGS");
  } finally { b.ctx.TrackValidate = V; }
});

// track-designer:71 (734x343 / 852x344 at 100 %, foot tucked): the screen
// arranger's entry took a fourth 44 px grid row and the dialog scrolled 16 px.
// Tucked, it floats at the foot's end at a fixed width the status line keeps clear.
// The entry shares the body's cell (no fourth row) at its end. An absolute bottom anchored it to the visible box, so
// a dialog that scrolls at UI SIZE 150 % put it over SHARE & FILES (CI run 44853962507, 852x344@150).
test("closing the designer cancels candidate and thumbnail work before the next visit", async () => {
  const b = bootScreen();
  openGreen(b);
  const frames = [], timers = new Map();
  let id = 0, drawn = 0, generated = 0;
  const realRandom = b.ctx.TrackRandom, realCanvas = b.ctx.DesignerCanvas;
  b.ctx.TrackRandom = { ...realRandom, designOne(...args) { generated++; return realRandom.designOne(...args); } };
  b.ctx.DesignerCanvas = { ...realCanvas, thumb(...args) { drawn++; return realCanvas.thumb(...args); } };
  b.ctx.requestAnimationFrame = fn => frames.push(fn);
  b.ctx.setTimeout = fn => { timers.set(++id, fn); return id; };
  b.ctx.clearTimeout = handle => timers.delete(handle);
  const flushFrames = () => { while (frames.length) frames.shift()(); };
  const flushTimer = () => { const [key, fn] = timers.entries().next().value; timers.delete(key); fn(); };
  b.D.toggleStartFrom();
  const pending = b.D.designed("FAST", 21);
  b.D.close();
  assert.equal(await pending, false);
  b.D.open();
  flushFrames();
  assert.equal(drawn, 0);
  assert.equal(generated, 0);
  assert.equal(b.D.state().candidates.length, 0);
  const fast = chipsIn(panes(b)[0], "FAST")[0];
  assert.equal(fast.disabled, false);
  assert.equal(fast.getAttribute("aria-pressed"), "false");
  assert.equal(b.D.toggleStartFrom(), true, "the card panel reopens");
  flushFrames();
  assert.ok(drawn > 40);
  const fresh = b.D.designed("FAST", 22);
  while (timers.size) flushTimer();
  assert.equal(await fresh, true);
  assert.equal(generated, 16);
  assert.equal(b.D.state().candidates.length, 4);
  b.D.close();
  flushFrames();
  assert.equal(b.D.state().candidates.length, 0);
});

// #6872 R4: UNDO / REDO / load reset the elevation strip like the map, so a
// drag or live height from the previous design never survives into the next.
test("UNDO, REDO and load reset the elevation strip (#6872 R4)", () => {
  const b = bootScreen();
  let resets = 0;
  const real = b.ctx.DesignerProfile;
  b.ctx.DesignerProfile = Object.assign({}, real, { create(c, hooks) {
    const api = real.create(c, hooks), orig = api.reset;
    api.reset = () => { resets++; return orig(); };
    return api;
  } });
  openGreen(b);
  b.D.randomise(9);           // a second edit: something to undo
  let n = resets;
  assert.equal(b.D.undo(), true);
  assert.ok(resets > n, "undo resets the profile");
  n = resets;
  assert.equal(b.D.redo(), true);
  assert.ok(resets > n, "redo resets the profile");
  n = resets;
  b.D.load(plain(b.D.state().design), "load");
  assert.ok(resets > n, "load resets the profile");
});

// #6872 R5 (bridge panel EDIT index)
function bridgeFakeEl(tag) {
  const e = { tag, children: [], dataset: {}, value: "", hidden: false, disabled: false, textContent: "", attrs: {}, fn: null,
    appendChild(c) { this.children.push(c); return c; }, append(...cs) { this.children.push(...cs); },
    removeChild(c) { this.children.splice(this.children.indexOf(c), 1); },
    get firstChild() { return this.children[0] || null; },
    setAttribute(k, v) { this.attrs[k] = v; }, focus() {}, trim() { return this; } };
  return e;
}

function bootBridgePanel() {
  const { ctx } = bootEditor();
  ctx.document = { createElement: bridgeFakeEl };
  vm.runInContext(read("js/editor/props.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/editor/props.js") });
  loadDom(ctx);   // Dom.paintPressed (#9662): dom.js loads long before this module
  vm.runInContext(read("js/editor/bridge-panel.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/editor/bridge-panel.js") });
  const el = (tag, cls, text) => { const e = bridgeFakeEl(tag); e.textContent = text || ""; return e; };
  const btn = (label, cls, fn) => { const e = bridgeFakeEl("button"); e.textContent = label; e.fn = fn; return e; };
  const group = () => bridgeFakeEl("div");
  const changes = [];
  const panel = ctx.DesignerBridges.create({ el, btn, group, onChange: (d, msg) => changes.push({ d, msg }) });
  const find = (n, pred) => { const out = []; (function w(x) { if (pred(x)) out.push(x); x.children.forEach(w); })(n); return out; };
  return { panel, ctx, changes, find };
}

test("bridge panel: removing another bridge drops the EDIT index so apply cannot write to a different bridge (R5)", () => {
  const { panel, find, changes } = bootBridgePanel();
  const d = Object.assign(design(), { bridges: [{ s: 0.1, halfM: 160, rise: 8 }, { s: 0.4, halfM: 160, rise: 8 }, { s: 0.7, halfM: 160, rise: 8 }] });
  panel.refresh({ design: d, sel: 3 });
  const list = find(panel.root, (x) => x.dataset && x.dataset.role === "bridge-list")[0];
  const rows = () => list.children;
  const edit2 = rows()[2].children.find((c) => c.textContent === "EDIT");
  edit2.fn();                                              // editing bridge 3 (index 2)
  const apply = find(panel.root, (x) => x.dataset && x.dataset.role === "apply-bridge")[0];
  assert.equal(apply.hidden, false, "editing is armed");
  // The list shrinks behind the panel (REMOVE of bridge 1, or an UNDO): index 2 no longer exists… and index 1 would be the wrong bridge.
  const shrunk = Object.assign({}, d, { bridges: [d.bridges[1], d.bridges[2]] });
  panel.refresh({ design: shrunk, sel: 3 });
  assert.equal(apply.hidden, true, "a list change leaves edit mode");
  apply.fn();
  assert.equal(changes.length, 0, "apply with no bridge being edited writes nothing");
  // Same length, different content (reorder / undo) also drops it.
  rows()[0].children.find((c) => c.textContent === "EDIT").fn();
  assert.equal(apply.hidden, false);
  panel.refresh({ design: Object.assign({}, shrunk, { bridges: [shrunk.bridges[1], shrunk.bridges[0]] }), sel: 3 });
  assert.equal(apply.hidden, true, "a reorder leaves edit mode");
});

test("a first stamp on an empty sheet whose splice is refused leaves no seed loop and no undo entry (#7317 row 8)", () => {
  // The sheet stays empty when open's RANDOMISE finds no clean loop in 12 tries.
  const b = bootScreen(), rand = b.ctx.TrackRandom;
  b.ctx.TrackRandom = Object.assign({}, rand, { generateValid: () => ({ ok: false, pts: [] }) });
  // The empty sheet's seed is the wall clock (blank()), and the real splice refuses
  // ~1 in 2000 seed loops (seed 2344970379, #13796). Pin the VM clock so the
  // accepted first stamp below seeds a known loop.
  const VmDate = vm.runInContext("Date", b.ctx), realNow = VmDate.now;
  VmDate.now = () => 12345;
  try { b.D.init(b.G, { custom: b.C, root: b.root }); b.D.open(); } finally { VmDate.now = realNow; }
  b.ctx.TrackRandom = rand;
  assert.equal(b.D.state().design.seed, 12345, "the empty sheet carries the pinned seed");
  const before = b.D.state();
  assert.ok(before.design.pts.length < 3, "a fresh screen starts on an empty sheet");
  const orig = b.ctx.TrackStamps, seen = [];
  b.ctx.TrackStamps = Object.assign({}, orig, { splice: (pts) => { seen.push(pts.length); return { ok: false, reason: "no room to rejoin the loop here" }; } });
  assert.equal(b.D.applyStamp(-1, null, "corner"), false, "the refused stamp reports failure");
  b.ctx.TrackStamps = orig;
  assert.ok(seen[0] >= 3, "the splice was tried on the seed loop");
  const after = b.D.state();
  assert.deepEqual(plain(after.design.pts), plain(before.design.pts), "the seed loop is not left on the sheet");
  assert.equal(after.undo, before.undo, "no orphan seed undo entry");
  assert.equal(b.D.applyStamp(-1, null, "corner"), true, "an accepted first stamp still seeds and stamps");
  assert.ok(b.D.state().design.pts.length >= 3);
  assert.equal(b.D.state().undo, before.undo + 1, "seed and stamp are one undo entry");
});

test("a first stamp on an unlucky wall-clock seed retries derived seeds and stores the one it used (#13815)", () => {
  const b = bootScreen(), rand = b.ctx.TrackRandom;
  vm.runInContext("Date.now = () => 2344970379", b.ctx);   // blank() seeds from the clock; this seed's loop refuses the splice
  b.ctx.TrackRandom = Object.assign({}, rand, { generateValid: () => ({ ok: false, pts: [] }) });
  b.D.init(b.G, { custom: b.C, root: b.root }); b.D.open();
  b.ctx.TrackRandom = rand;
  const before = b.D.state();
  assert.equal(before.design.seed, 2344970379);
  assert.ok(before.design.pts.length < 3, "a fresh screen starts on an empty sheet");
  const k = b.ctx.TrackStamps.KINDS.corner;
  assert.equal(b.ctx.TrackStamps.splice(rand.generate(2344970379, { targetL: 3800 }).pts, 0, 0, "corner", k.params).ok, false,
    "the clock seed's own loop refuses the stamp (the repro)");
  assert.equal(b.D.applyStamp(-1, null, "corner"), true, "the first stamp is accepted on a derived seed");
  const after = b.D.state();
  assert.ok(after.design.pts.length >= 3);
  const derived = [1, 2, 3, 4, 5, 6, 7].map((j) => b.ctx.Hash32.mix((2344970379 + j) >>> 0) >>> 0);
  assert.ok(derived.some((s) => s === after.design.seed),"the accepted derived seed is stored on the design");
  assert.equal(after.undo, before.undo + 1, "seed and stamp are one undo entry");
});

test("bridge panel measures the lap once per loop and heights, not on every commit that keeps them (#7317 row 6, #9517 m2)", () => {
  const { panel, ctx } = bootBridgePanel();
  const orig = ctx.TrackValidate; let builds = 0;
  ctx.TrackValidate = Object.assign({}, orig, { build: (d) => { builds++; return orig.build(d); } });
  const d = design(); d.heights = d.pts.map(() => 0);
  panel.refresh({ design: d, sel: 3 });
  assert.equal(builds, 1, "the first refresh measures the lap");
  panel.refresh({ design: Object.assign({}, d, { bridges: [{ s: 0.4, halfM: 160, rise: 8 }] }), sel: 3 });
  panel.refresh({ design: Object.assign({}, d, { heights: d.pts.map(() => 0) }), sel: 4 });
  assert.equal(builds, 1, "a bridge commit (heights re-sanitized into a new, equal array) keeps pts and skips the full build");
  const hilly = Object.assign({}, d, { heights: d.pts.map((_, i) => (i % 2 ? 20 : 0)) });
  panel.refresh({ design: hilly, sel: 4 });
  assert.equal(builds, 2, "a height edit re-measures: tr.total is a 3-D length");
  panel.refresh({ design: Object.assign({}, hilly, { pts: d.pts.map((p) => [p[0] * 1.1, p[1] * 1.1]) }), sel: 3 });
  assert.equal(builds, 3, "a new loop is measured again");
  ctx.TrackValidate = orig;
});

// #11028 G425: RANDOMISE (freshLoop) clears originId; UNDO back across it must bring the saved design's link back.
test("UNDO after RANDOMISE restores the saved design's library link (#11028 G425)", () => {
  const b = bootScreen();
  openGreen(b);
  const saved = b.D.save();
  assert.equal(saved.ok, true);
  const id = b.D.state().design.originId;
  assert.equal(id, saved.id);
  assert.equal(b.D.randomise(23), true);
  assert.equal(b.D.state().design.originId, undefined, "a new loop is a new circuit");
  assert.equal(b.D.undo(), true);
  assert.equal(b.D.state().design.originId, id, "UNDO brings the library link back");
  b.D.preview();
  const n = b.C.list().length;
  assert.equal(b.D.save().ok, true);
  assert.equal(b.C.list().length, n, "SAVE replaces the circuit instead of adding a copy");
});

test("opening another track link cancels the previous circuit's label choice and race", async () => {
  const b = bootPersistedScreen();
  openGreen(b, 7);
  b.ctx.ApexRoster = { LAZY_EDITOR: ["js/editor/designer.js"], LAZY_EDITOR_EDGES: [] };
  b.ctx.location = { hash: "", pathname: "/", search: "" };
  b.ctx.history = { replaceState() {} };
  let change;
  b.ctx.window.addEventListener = (type, fn) => { if (type === "hashchange") change = fn; };
  b.C.create(b.G, { load: async () => true });
  async function link(name) {
    b.D.setName(name);
    const saved = b.D.save();
    assert.ok(saved.ok);
    b.D.setName("FRIEND " + name);
    return "#track=" + await b.D.shareCode();
  }
  const alpha = await link("ALPHA");
  b.D.randomise(23); b.D.preview();
  const beta = await link("BETA");
  const ask = () => b.dom.document.body.children.find((n) => n.id === "td-label-ask");
  b.ctx.location.hash = alpha;
  assert.equal(await change(), true);
  assert.equal(b.D.race("tt"), false);
  const keep = ask().querySelector("#td-label-keep");
  b.ctx.location.hash = beta;
  assert.equal(await change(), true);
  assert.ok(!ask(), "replacement dismisses the old question");
  assert.equal(b.D.save().reason, "ask");
  const current = ask();
  keep.click(); // a delayed answer must not act on the new circuit
  assert.deepEqual(b.clicks, []);
  assert.ok(current && ask() === current);
  assert.deepEqual(JSON.parse(b.disk.get("apex26.customTracks")).items.map((it) => it.name), ["ALPHA", "BETA"]);
  current.querySelector("#td-label-theirs").click();
  assert.deepEqual(plain(b.C.list()).map((it) => it.name), ["ALPHA", "FRIEND BETA"]);
});

test("EXPORT turn markers match the preview after REVERSE, START HERE, insert, delete, or stamp without SAVE (#14655)", async () => {
  const b = bootHooked();
  openGreen(b);
  assert.equal(b.D.save().ok, true, "SAVE bakes turn fractions onto the design");
  const expectExportTurns = async (label) => {
    const v = b.D.preview();
    assert.ok(v.ok, label + ": checks pass");
    const env = await b.D.exportEnvelope();
    assert.ok(env?.design, label + ": export envelope");
    assert.deepEqual(plain(env.design.turns), plain(v.turns), label + ": exported turns match preview");
  };
  assert.equal(b.D.reverse(), true);
  await expectExportTurns("REVERSE");
  assert.equal(b.D.setStart(5), true);
  await expectExportTurns("START HERE");
  b.D.setTool("corner");
  assert.equal(b.D.applyStamp(3, 3), true);
  await expectExportTurns("stamp");
  const i = Math.floor(b.D.state().design.pts.length / 2);
  assert.equal(b.D.deletePoint(i), true);
  await expectExportTurns("delete");
  const P = b.D.state().design.pts;
  const ins = P.slice(0, 2).concat([[(P[1][0] + P[2][0]) / 2, (P[1][1] + P[2][1]) / 2]], P.slice(2));
  b.hooks.onChange(ins, "insert");
  await expectExportTurns("insert");
});

// #14811: banking is a fraction of the built lap, and a drag changes the lap length. Seed 23's T5 is
// the short corner where mapping on the control polygon alone still lost 1.2° to a 25 m drag.
for (const [seed, turn, i, dx, dz] of [[7, 2, 150, 80, 28], [23, 5, 12, -40, -14]]) {
  test(`a far move, move-span or nudge keeps T${turn}'s bank on its corner (seed ${seed}, #14811)`, () => {
    const b = bootHooked();
    openGreen(b, seed);
    assert.equal(b.D.setCornerBank(turn, -4), true);
    const v0 = b.D.preview(), P = plain(b.D.state().design.pts);
    const c = b.ctx.TrackInsight.corners(v0.tr, P, null, v0.turns)[turn - 1], k0 = Math.round(c.sApex / v0.tr.total * v0.tr.n) % v0.tr.n;
    const apex = [v0.tr.px[k0], v0.tr.pz[k0]];
    assert.ok(Math.hypot(P[i][0] - apex[0], P[i][1] - apex[1]) > 300, "the moved point is far from the corner");
    const bank = (tr) => {   // degrees where the road passes the old apex
      let at = 0, best = Infinity;
      for (let k = 0; k < tr.n; k++) { const d = Math.hypot(tr.px[k] - apex[0], tr.pz[k] - apex[1]); if (d < best) { best = d; at = k; } }
      return b.Tracks.bankAngle(tr, at / tr.n * tr.total) * 180 / Math.PI;
    };
    const was = bank(v0.tr);
    near(Math.abs(was), 4, 0.05, "banked before the move");
    for (const [kind, len] of [["move", 1], ["move-span", 5], ["nudge", 1], ["nudge-span", 5]]) {
      b.hooks.onChange(P.map((p, j) => (j >= i && j < i + len ? [p[0] + dx, p[1] + dz] : p)), kind);
      const v = b.D.preview();
      assert.notEqual(v.tr.total, v0.tr.total, kind + " changes the lap length");
      near(bank(v.tr), was, 0.2, kind);
      b.D.undo();
    }
  });
}

// #11028 G431: the SAME CIRCUIT sheet is fixed to body; close() must drop it, and a second SAVE adds none.
test("a second SAVE reuses the open label dialog; close() removes it (#11028 G431)", () => {
  const b = bootScreen();
  openGreen(b);
  b.D.setName("MY RING");
  assert.equal(b.D.save().ok, true);
  const shared = Object.assign(b.C.sanitize(b.D.state().design), { name: "THEIR NAME" });
  const asks = () => b.dom.document.body.children.filter((n) => n.id === "td-label-ask");
  b.D.open({ design: shared, shared: true }); b.D.preview();
  assert.equal(b.D.save().reason, "ask");
  assert.equal(b.D.save().reason, "ask");
  assert.equal(asks().length, 1, "no duplicate #td-label-ask");
  b.D.close();
  assert.equal(asks().length, 0, "close() leaves no orphaned dialog");
  b.D.open(); b.D.preview();
  b.D.open({ design: shared, shared: true }); b.D.preview();
  assert.equal(b.D.save().reason, "ask", "the next visit asks again");
  assert.equal(asks().length, 1);
  asks()[0].querySelector("#td-label-keep").click();
  assert.equal(asks().length, 0);
  assert.equal(b.C.get(shared.id).name, "MY RING");
});

// #15374 A9: the elevation strip checked the screen's selection against the LAST BUILT lap's
// point count, then reported its own "nothing selected" back, so a new end point lost its selection.
const selectedAtLoopEnd = () => {
  const b = bootScreen();
  b.D.init(b.G, { custom: b.C, root: b.root });
  b.D.open(); b.D.load(design()); b.D.preview();
  const N = b.D.state().design.pts.length;
  b.D.selectRange(2, -1);
  assert.equal(b.D.state().sel, 2, "a point is selected before the edit");
  return { b, N };
};
test("a corner stamped near the end of the loop keeps its new point selected (#15374 A9)", () => {
  const { b, N } = selectedAtLoopEnd();
  assert.equal(b.D.applyStamp(N - 2, N - 2, "corner"), true, "the stamp takes");
  const n = b.D.state().design.pts.length, sel = b.D.state().sel;
  assert.ok(sel >= N && sel < n, `the stamp's own point stays selected (sel ${sel}, was ${N} points, now ${n})`);
  b.D.preview();
  assert.equal(b.D.state().sel, sel, "and the rebuilt preview keeps it");
});
test("a point dragged out of the closing segment stays selected when it lands (#15374 A9)", () => {
  const { b, N } = selectedAtLoopEnd();
  const p = b.D.state().design.pts, v = b.D.state().view, a = p[N - 1], z = p[0];
  const mid = [(a[0] + z[0]) / 2, (a[1] + z[1]) / 2];
  const at = { clientX: (v.cx - mid[0]) * v.scale + v.w / 2, clientY: (v.cz - mid[1]) * v.scale + v.h / 2, pointerId: 1, pointerType: "mouse" };
  // Zoomed in on the road, clear of the handles either side (as the zones insert test above).
  const fire = (type, extra) => b.dom.dispatch(b.root.querySelector("canvas"), Object.assign({ type }, at, extra));
  fire("wheel", { deltaY: -2000 }); fire("pointerdown"); fire("pointerup");
  assert.equal(b.D.state().design.pts.length, N + 1, "the closing segment took a new point");
  assert.equal(b.D.state().sel, N, "and it is the selected one");
  b.D.preview();
  assert.equal(b.D.state().sel, N, "after the preview is rebuilt too");
});

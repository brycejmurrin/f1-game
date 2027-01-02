/* THE BUSY PLATE KEEPS ITS MAP SLOT STILL (js/ui/loading-screen.js, #11466).
 * The body-attribute observer re-fits and redraws #ld-map when the shared layout
 * moves the map slot (data-width / data-density). busy() ("Please wait") keeps
 * the last flyby's circuit in mapTrack, so a rotation or density flip under the
 * busy plate used to redraw that circuit into the card. Checked without a
 * browser: the observer runs over a flyby (the control) and stays quiet in busy.
 *
 * Run: node --test tests/unit/loading-screen-busy.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

/** An element that accepts anything: every unknown member is a no-op function
 *  returning another such element, so paint()/drawMap() run without a DOM. */
function stubEl(extra = {}) {
  const props = { dataset: {}, style: { setProperty(k, v) { this[k] = v; } }, hidden: true, offsetWidth: 0, ...extra };
  return new Proxy(props, {
    get(t, k) {
      if (k in t) return t[k];
      if (k === Symbol.toPrimitive || k === "then") return undefined;
      return () => stubEl();
    },
    set(t, k, v) { t[k] = v; return true; },
  });
}

function boot() {
  const els = new Map();
  const $ = (id) => { if (!els.has(id)) els.set(id, stubEl(id === "ld-card" ? { offsetHeight: 200 } : {})); return els.get(id); };
  const observers = [];
  const body = stubEl({ dataset: { width: "wide", density: "full" } });
  const sb = { Math, JSON, Object, Array, Number, String, isFinite, Date, console, Promise,
    setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
    addEventListener() {}, removeEventListener() {}, devicePixelRatio: 1,
    getComputedStyle: () => ({ maxHeight: "100px" }),   // fitCard's cap; the card below is taller
    MutationObserver: class { constructor(cb) { this.cb = cb; observers.push(this); } observe() {} },
    document: { getElementById: $, createElement: () => stubEl({ kids: [], append(...k) { this.kids.push(...k); } }), documentElement: stubEl(), body },
    navigator: { getGamepads: () => [] }, matchMedia: () => ({ matches: false }),
    Log: { info() {}, warn() {} }, Teams: { LIST: [] }, Dom: { skipButton: () => stubEl() } };
  sb.window = sb;
  vm.runInNewContext(read("js/ui/loading-card.js").replace(/^const\b/gm, "var"), sb, { filename: absSrc("js/ui/loading-card.js") });
  withM4(sb);
  vm.runInNewContext(read("js/ui/loading-screen.js").replace(/^const\b/gm, "var"), sb, { filename: absSrc("js/ui/loading-screen.js") });
  const draws = [];
  const TrackMaps = {
    corners: () => [],
    fitCanvas: () => ({ w: 280, h: 188 }),
    draw: (...a) => { draws.push(a); },
  };
  const store = { get: (k, d) => d, set() {} };
  const screen = sb.LoadingScreen.create({ $, store, Tracks: { LIST: [] }, TrackMaps, Flags: { svg: () => "" } });
  assert.equal(observers.length, 1, "one body-attribute observer");
  /** Flip the layout so the map slot moves (full -> compact or back), as a rotation would. */
  const flip = () => {
    body.dataset.density = body.dataset.density === "compact" ? "full" : "compact";
    observers[0].cb([]);
  };
  return { $, els, screen, root: $("loading"), card: $("ld-card"), draws, flip };
}
const info = { hasWorld: true, track: { name: "Monza", country: "Italy", id: "monza" } };

test("control: a density flip over a flyby re-fits and redraws the map", () => {
  const { screen, root, draws, flip } = boot();
  screen.run(info, () => {});
  assert.equal(root.dataset.phase, "run");
  assert.ok(draws.length > 0, "the flyby drew its circuit");
  const before = draws.length;
  flip();
  assert.ok(draws.length > before, "the observer redrew the map in the moved slot");
});

test("busy(): a density flip under 'Please wait' re-fits the card but does not redraw the last circuit", () => {
  const { screen, root, card, draws, flip } = boot();
  screen.run(info, () => {});
  assert.ok(draws.length > 0, "the flyby drew its circuit");
  screen.stop();   // the race took the screen; stop() leaves mapTrack set
  assert.equal(screen.busy("x"), true);
  assert.equal(root.dataset.phase, "busy");
  const before = draws.length;
  delete card.style["--ld-fit"];
  flip();
  assert.equal(card.style["--ld-fit"], "0.500", "the busy card is still re-fitted to the moved slot");
  flip();
  assert.equal(draws.length, before, "TrackMaps.draw is not called under the busy plate");
});

/** #ld-meta as a real list, so the facts on the card can be read back. */
function factList(els) {
  const meta = { kids: [], replaceChildren() { this.kids = []; },
    appendChild(pair) { this.kids.push(pair); pair.remove = () => { this.kids = this.kids.filter((k) => k !== pair); }; } };
  els.set("ld-meta", meta);
  return () => meta.kids.filter((p) => p.kids[0].textContent === "STATUS").map((p) => p.kids[1].textContent);
}

test("the card names the load's stage, in order, and never after the load (#16354)", () => {
  const { screen, els } = boot();
  const stage = factList(els);
  screen.prep(info);
  assert.deepEqual(stage(), [], "no stage under the cold-compile scrim: the card is hidden");
  screen.garage(info);
  assert.deepEqual(stage(), [], "the drive-out owns the screen");
  screen.building(info);
  assert.deepEqual(stage(), ["BUILDING"]);
  screen.run(info, () => {});
  assert.deepEqual(stage(), ["READY"], "one row, moved on");
  screen.handoff();
  assert.deepEqual(stage(), ["STARTING"]);
  screen.stop();
  screen.busy("x");
  assert.deepEqual(stage(), [], "'Please wait' is not a stage of a load");
});

test("a card with no world behind it is still BUILDING, and a finished plate has no stage (#16354)", () => {
  const { screen, els } = boot();
  const stage = factList(els);
  screen.run({ ...info, hasWorld: false }, () => {});
  assert.deepEqual(stage(), ["BUILDING"]);
  screen.hold(info);
  assert.deepEqual(stage(), []);
});

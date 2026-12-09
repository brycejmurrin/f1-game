/* skip-button-sites.test.mjs — #9576 m2: the five SKIP buttons the game builds at runtime, recorded through their
 * real call paths (id, class, label, `type`, hidden). Specs and the Escape doors read these ids and labels, so
 * moving the five builders onto Dom.skipButton must leave every record byte-identical. Written before the move
 * and unchanged by it.
 *   #ld-skip                 js/ui/loading-screen.js showSkip (garage SKIP, then the flyby's SKIP TO RACE)
 *   #cs-arrival-alt          js/garage/arrival.js create (the drive-in's second way out)
 *   #retired-skip            js/race/retired-card.js (SKIP TO RESULTS)
 *   #ceremony-cooldown-skip  js/race/cooldown-lap.js mountSkip
 *   #ceremony-parc-skip      js/race/parc-ferme.js start
 * Run: node --test tests/unit/skip-button-sites.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

/** Enough of an element for the five builders and their hosts. */
class FakeEl {
  constructor(tag) {
    Object.assign(this, { tagName: tag.toUpperCase(), id: "", className: "", type: "", hidden: false, textContent: "",
      attrs: {}, children: [], listeners: {}, parentNode: null, dataset: {} });
    this.style = { setProperty() {}, cssText: "" };
    this.classList = { toggle() {}, add() {}, remove() {}, contains: () => false };
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  hasAttribute(k) { return k in this.attrs; }
  toggleAttribute(k, on) { if (on) this.attrs[k] = ""; else delete this.attrs[k]; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((g) => g !== f); }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  append(...cs) { for (const c of cs) this.appendChild(c); }
  insertBefore(c, ref) { c.parentNode = this; const i = this.children.indexOf(ref); this.children.splice(i < 0 ? this.children.length : i, 0, c); return c; }
  removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; }
  focus() {}
  click() { for (const f of this.listeners.click || []) f(); if (typeof this.onclick === "function") this.onclick(); }
  getBoundingClientRect() { return { width: 48, height: 48 }; }
}

/** A document whose createElement records every element made, and getElementById finds them once appended. */
function fakeDocument() {
  const made = [], body = new FakeEl("body"), byId = new Map();
  const find = (id, n = body) => { if (n.id === id) return n; for (const c of n.children) { const f = find(id, c); if (f) return f; } return null; };
  const document = { body, documentElement: new FakeEl("html"),
    createElement: (t) => { const e = new FakeEl(t); made.push(e); return e; },
    getElementById: (id) => byId.get(id) || find(id) };
  return { document, made, byId };
}

const record = (b) => b && { tag: b.tagName, id: b.id, className: b.className, text: b.textContent, type: b.type, hidden: !!b.hidden };
const button = (made, id) => made.find((e) => e.tagName === "BUTTON" && e.id === id);

test("#ld-skip: the garage's SKIP, then the flyby's SKIP TO RACE", () => {
  const { document, made } = fakeDocument();
  const els = new Map();
  const $ = (id) => { if (!els.has(id)) els.set(id, new FakeEl("div")); return els.get(id); };
  const sb = { Math, JSON, Object, Array, Number, String, isFinite, console, Date: { now: () => 10000 },
    setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {}, addEventListener() {}, removeEventListener() {},
    document: { ...document, getElementById: $ }, navigator: { getGamepads: () => [] }, matchMedia: () => ({ matches: false }),
    Log: { info() {}, warn() {} } };
  sb.window = sb;
  vm.runInNewContext(read("js/ui/loading-card.js").replace(/^const\b/gm, "var"), sb, { filename: absSrc("js/ui/loading-card.js") });
  withM4(sb); loadDom(sb);
  vm.runInNewContext(read("js/ui/loading-screen.js").replace(/^const\b/gm, "var"), sb, { filename: absSrc("js/ui/loading-screen.js") });
  const store = { get: (k, d) => d, set() {} };
  const screen = sb.LoadingScreen.create({ $, store, Tracks: { LIST: [] }, TrackMaps: { corners: () => [] }, Flags: { svg: () => "" } });
  screen.garage({ track: { name: "Monza", country: "Italy", id: "monza" }, session: "race" }, () => {}, false);
  screen.ready();
  const b = button(made, "ld-skip");
  assert.deepEqual(record(b), { tag: "BUTTON", id: "ld-skip", className: "", text: "SKIP", type: "button", hidden: false });
  assert.equal($("loading").children.includes(b), true, "appended to #loading");
  assert.equal(typeof b.onclick, "function", "a screen reader's activation still skips");
});

test("#cs-arrival-alt: built hidden, empty, right after #cs-arrival-skip", () => {
  const { document, made } = fakeDocument();
  const els = new Map();
  const $ = (id) => { if (!els.has(id)) { const e = new FakeEl("div"); e.id = id; els.set(id, e); } return els.get(id); };
  const row = new FakeEl("div"); row.appendChild($("cs-arrival-skip"));
  const sb = { Math, JSON, Object, Array, Number, String, isFinite, console, document, performance: { now: () => 0 } };
  const ctx = vm.createContext(sb);
  seedLog(ctx); loadDom(ctx);
  for (const f of ["js/garage/crew-draw.js", "js/garage/arrival.js"]) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  vm.runInContext("GarageArrival", ctx).create((id) => (id === "cs-arrival-alt" ? null : $(id)), () => true);
  const b = button(made, "cs-arrival-alt");
  assert.deepEqual(record(b), { tag: "BUTTON", id: "cs-arrival-alt", className: "", text: "", type: "button", hidden: true });
  assert.deepEqual(row.children.map((c) => c.id), ["cs-arrival-skip", "cs-arrival-alt"], "after SKIP in DOM and focus order");
});

test("#retired-skip: SKIP TO RESULTS clicks the pause menu's own control", () => {
  const { document, made, byId } = fakeDocument();
  const pm = new FakeEl("button"); pm.id = "pm-skip-results"; byId.set(pm.id, pm);
  let pressed = 0; pm.addEventListener("click", () => pressed++);
  const ctx = vm.createContext({ document, performance: { now: () => 0 }, requestAnimationFrame: () => 1, Date });
  seedLog(ctx); loadDom(ctx);
  for (const f of ["js/core/mat4.js", "js/race/real-race-boot.js", "js/race/race-control.js", "js/race/retired-card.js"]) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  vm.runInContext("RetiredCard", ctx).preview(true);
  const b = button(made, "retired-skip");
  assert.deepEqual(record(b), { tag: "BUTTON", id: "retired-skip", className: "", text: "SKIP TO RESULTS", type: "button", hidden: false });
  assert.deepEqual(b.parentNode.children.map((c) => c.tagName), ["B", "SPAN", "BUTTON"]);
  b.click();
  assert.equal(pressed, 0, "a HUD preview never skips");
});

test("#ceremony-cooldown-skip: SKIP TO PARC FERMÉ, a bigbtn tagged for the ceremony", () => {
  const { document, made } = fakeDocument();
  const ctx = vm.createContext({ Math, JSON, Object, Array, Number, String, isFinite, console, document });
  seedLog(ctx); loadDom(ctx);
  for (const f of ["js/core/mat4.js", "js/race/real-race-boot.js", "js/race/session-kind.js", "js/race/cooldown-lap.js"]) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  const host = new FakeEl("div");
  let skipped = 0;
  const cd = vm.runInContext("CooldownLap", ctx).create({});
  cd.mountSkip(host, () => skipped++);
  const b = button(made, "ceremony-cooldown-skip");
  assert.deepEqual(record(b), { tag: "BUTTON", id: "ceremony-cooldown-skip", className: "bigbtn", text: "SKIP TO PARC FERMÉ", type: "button", hidden: false });
  assert.equal(b.getAttribute("data-ceremony-skip"), "cooldown");
  assert.equal(b.parentNode, host);
  b.click();
  assert.equal(skipped, 1, "the click reaches onSkip");
});

test("#ceremony-parc-skip: SKIP, a bigbtn after the PARC FERMÉ caption", () => {
  const { document, made } = fakeDocument();
  const ctx = vm.createContext({ Math, JSON, Object, Array, Number, String, isFinite, console, document });
  seedLog(ctx); loadDom(ctx);
  vm.runInContext(read("js/race/parc-ferme.js"), ctx, { filename: absSrc("js/race/parc-ferme.js") });
  let skipped = 0;
  const pf = vm.runInContext("ParcFerme", ctx).create({ cars: [], player: { px: 0, pz: 0, s: 0 }, gfx: { isMobile: true } });
  pf.start({ frozen: true, onSkip: () => skipped++ });
  const b = button(made, "ceremony-parc-skip");
  assert.deepEqual(record(b), { tag: "BUTTON", id: "ceremony-parc-skip", className: "bigbtn", text: "SKIP", type: "button", hidden: false });
  assert.deepEqual(b.parentNode.children.map((c) => c.tagName), ["P", "BUTTON"]);
  b.click();
  assert.equal(skipped, 1, "the click reaches onSkip");
});

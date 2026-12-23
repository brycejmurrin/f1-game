/* results-story.test.mjs — a classified retiree keeps podium place and points (#4931).
 * Run: node --test tests/unit/results-story.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const rel = "js/ui/results-story.js";
const ctx = vm.createContext({ Dom: {} });
vm.runInContext(fs.readFileSync(path.join(ROOT, rel), "utf8"), ctx, { filename: absSrc(rel) });
const { summary } = vm.runInContext("ResultsStory", ctx);
const car = (id, x = {}) => ({ driverId: id, classified: true, ...x });
const points = [25, 18, 15, 12];

test("classified P3 retiree stays on the podium and keeps points", () => {
  const order = [car("a"), car("b"), car("c", { isPlayer: true, retired: true, dnf: "DNF" }), car("d")];
  const s = summary(order, { points });
  assert.equal(s.podium.length, 3);
  assert.equal(s.player.out, "DNF");
  assert.equal(s.player.points, 15);
});

test("unclassified retiree and DSQ are off the podium and score nothing", () => {
  const order = [car("a"), car("b", { retired: true, classified: false }), car("c", { dsq: true, classified: false }), car("d")];
  const s = summary(order, { points });
  assert.deepEqual(s.podium.map((p) => p.car.driverId), ["a"]);
});

// #13111 m2: the story head printed the raw cause ("mechanical"); the sheet says DNF.
test("the player's story head reads DNF for a raw retirement cause, never the cause", () => {
  const made = [];
  const el = (tag, cls, text) => {
    const n = { tag, text: text == null ? "" : String(text), kids: [], style: { setProperty() {} },
      setAttribute() {}, appendChild(k) { this.kids.push(k); return k; }, append(...k) { this.kids.push(...k); } };
    made.push(n); return n;
  };
  const c2 = vm.createContext({ Dom: { el } });
  vm.runInContext(fs.readFileSync(path.join(ROOT, rel), "utf8"), c2, { filename: absSrc(rel) });
  const RS = vm.runInContext("ResultsStory", c2);
  const order = [car("a"), car("b"), car("c"), car("p", { isPlayer: true, retired: true, classified: false, dnf: "mechanical" })];
  RS.render({ cssCol: () => "#fff" }, order, { points, dnfOf: (c) => (c.retired ? c.dnf : null) });
  const texts = made.map((n) => n.text);
  assert.equal(texts.filter((t) => t === "DNF").length, 1, "the head names the DNF");
  assert.ok(!texts.some((t) => /mechanical/.test(t)), "the raw cause never prints");
  assert.equal(RS.outLabel("DSQ +5s"), "DSQ");
  assert.equal(RS.outLabel("NC"), "NC");
});

// #14475 R3: LAST OUT's runner-up stood on the story podium under "A tough finish / DNF".
test("an eliminated P2 heads the story with its place; a classified mechanical retirement still reads DNF", () => {
  const headOf = (x) => {
    const el = (tag, cls, text) => ({ tag, text: text == null ? "" : String(text), kids: [], style: { setProperty() {} },
      setAttribute() {}, appendChild(k) { this.kids.push(k); return k; }, append(...k) { this.kids.push(...k); } });
    const c2 = vm.createContext({ Dom: { el } });
    vm.runInContext(fs.readFileSync(path.join(ROOT, rel), "utf8"), c2, { filename: absSrc(rel) });
    const me = car("p", { isPlayer: true, retired: true, ...x.car });
    const order = [car("a"), car("b"), car("c"), car("d")];
    order.splice(x.pos - 1, 0, me);
    return vm.runInContext("ResultsStory", c2).render({ cssCol: () => "#fff" }, order, { points }).kids[0].kids.map((k) => k.text);
  };
  assert.deepEqual(headOf({ pos: 2, car: { dnf: "eliminated" } }), ["On the podium", "P2 · ELIMINATED · 18 points"]);
  assert.deepEqual(headOf({ pos: 4, car: { dnf: "eliminated" } }), ["A tough finish", "P4 · ELIMINATED · 12 points"]);
  assert.deepEqual(headOf({ pos: 2, car: { dnf: "mechanical" } }), ["A tough finish", "DNF · 18 points"]);
  assert.deepEqual(headOf({ pos: 2, car: { dnf: "eliminated", classified: false } }), ["A tough finish", "DNF"]);
});

// #14016 N5: the podium bar drew Mercedes' near-black body paint on --carbon, invisible.
test("every team's podium bar reaches 3:1 on --carbon", () => {
  const tctx = vm.createContext({ M4: { isObj: (v) => !!v && typeof v === "object" && !Array.isArray(v) } });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/data/teams.js"), "utf8") + "\n;globalThis.Teams = Teams;", tctx, { filename: absSrc("js/data/teams.js") });
  const { podiumBar } = vm.runInContext("ResultsStory", ctx);
  const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const carbon = (h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const tok = /--carbon:\s*#([0-9a-fA-F]{6})/.exec(fs.readFileSync(path.join(ROOT, "css/tokens.css"), "utf8"));
  assert.ok(tok, "--carbon is a hex token");
  const bg = lum(carbon(tok[1]));
  const podiumContrast = (c) => (Math.max(lum(c), bg) + 0.05) / (Math.min(lum(c), bg) + 0.05);
  const teams = [...tctx.Teams.LIST, tctx.Teams.DEFAULT_CUSTOM];
  assert.ok(teams.length >= 11);
  for (const t of teams) {
    const bar = podiumBar(t);
    assert.ok(podiumContrast(bar) >= 3, `${t.id}: ${podiumContrast(bar).toFixed(2)}:1`);
  }
  const merc = tctx.Teams.byId("mercedes");
  assert.deepEqual(Array.from(podiumBar(merc)), Array.from(merc.color2), "a near-black body takes the team accent");
  const fer = tctx.Teams.byId("ferrari");
  assert.deepEqual(Array.from(podiumBar(fer)), Array.from(fer.color), "a readable body paint is kept");
  assert.equal(podiumBar(null), null, "no team: the CSS --red fallback");
});

/* results-story.test.mjs — a classified retiree keeps podium place and points (#4931).
 * Also Teams.ink, the one on-screen colour per team (#16335; the podium bar was its first user): every team is readable,
 * keeps its hue, and is no closer to another team than today; a scan fails when a screen draws the raw body colour.
 * Run: node --test tests/unit/results-story.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { gameSource } from "../helpers/game-source.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const rel = "js/ui/results-story.js";
const ctx = vm.createContext({ Dom: {}, Teams: { ink: (t) => t && t.color } });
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
  const c2 = vm.createContext({ Dom: { el }, Teams: { ink: (t) => t && t.color } });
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
    const c2 = vm.createContext({ Dom: { el }, Teams: { ink: (t) => t && t.color } });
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

// ── #16335: Teams.ink ──
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const sb = withM4({ Math, Object, Array, Number, String });
vm.runInNewContext(read("js/data/teams.js").replace(/^const\b/gm, "var"), sb, { filename: absSrc("js/data/teams.js") });
vm.runInNewContext(read("js/data/legends.js").replace(/^const\b/gm, "var"), sb, { filename: absSrc("js/data/legends.js") });
const { Teams } = sb;
// Each legend's tribute car is a team too, in his own two paints.
const LEGENDS = sb.Legends.LIST.map((l) => ({ id: l.id, color: l.livery.c1, color2: l.livery.c2 }));
const ink = (t) => { const c = Teams.ink(t); return c && Array.from(c); };

const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
const nearBlack = (c) => Math.max(...c) < 0.16;
const SHEET = [0x21, 0x21, 0x2a].map((v) => v / 255);   // the lightest dark sheet a results or career table sits on

function hueOf([r, g, b]) {
  const hi = Math.max(r, g, b), d = hi - Math.min(r, g, b);
  if (d < 0.03) return null;   // a white, silver or grey has no hue to keep
  const h = hi === r ? (g - b) / d : hi === g ? 2 + (b - r) / d : 4 + (r - g) / d;
  return (h * 60 + 360) % 360;
}

function lab(c) {
  const [r, g, b] = c.map(lin), f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const x = f((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047);
  const y = f(0.2126729 * r + 0.7151522 * g + 0.072175 * b);
  const z = f((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
/** CIEDE2000. */
function dE(p, q) {
  const [L1, a1, b1] = lab(p), [L2, a2, b2] = lab(q), R = Math.PI / 180;
  const pow7 = (c) => Math.sqrt(c ** 7 / (c ** 7 + 25 ** 7));
  const G = 1.5 - 0.5 * pow7((Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2);
  const c1 = Math.hypot(a1 * G, b1), c2 = Math.hypot(a2 * G, b2);
  const h1 = (Math.atan2(b1, a1 * G) / R + 360) % 360, h2 = (Math.atan2(b2, a2 * G) / R + 360) % 360;
  let dh = h2 - h1;
  if (dh > 180) dh -= 360; else if (dh < -180) dh += 360;
  const dH = 2 * Math.sqrt(c1 * c2) * Math.sin(dh / 2 * R), Lm = (L1 + L2) / 2 - 50, cm = (c1 + c2) / 2, hm = h1 + dh / 2;
  const T = 1 - 0.17 * Math.cos((hm - 30) * R) + 0.24 * Math.cos(2 * hm * R) + 0.32 * Math.cos((3 * hm + 6) * R) - 0.2 * Math.cos((4 * hm - 63) * R);
  const l = (L2 - L1) / (1 + 0.015 * Lm ** 2 / Math.sqrt(20 + Lm ** 2)), c = (c2 - c1) / (1 + 0.045 * cm), h = dH / (1 + 0.015 * cm * T);
  const hw = (hm + 360) % 360, rt = -2 * pow7(cm) * Math.sin(60 * Math.exp(-(((hw - 275) / 25) ** 2)) * R);
  return Math.sqrt(l * l + c * c + h * h + rt * c * h);
}

test("every team's on-screen colour reaches 3:1 on the dark sheets", () => {
  const carbon = /--carbon:\s*#([0-9a-fA-F]{6})/.exec(read("css/tokens.css"))[1].match(/../g).map((h) => parseInt(h, 16) / 255);
  const teams = [...Teams.LIST, Teams.DEFAULT_CUSTOM, ...LEGENDS];
  assert.ok(teams.length >= 24);
  for (const t of teams) for (const bg of [carbon, SHEET]) {
    const r = ratio(ink(t), bg);
    assert.ok(r >= 3, `${t.id}: ${r.toFixed(2)}:1`);
  }
});

test("every team keeps its own hue, except a near-black one", () => {
  for (const t of [...Teams.LIST, ...LEGENDS]) {
    const want = hueOf(nearBlack(t.color) ? t.color2 : t.color), got = hueOf(ink(t));
    if (want === null) { assert.equal(got, null, `${t.id} stays neutral`); continue; }
    const d = Math.abs(want - got);   // 8-bit rounding alone turns a near-silver (Fangio) by 3 degrees
    assert.ok(Math.min(d, 360 - d) < 4, `${t.id}: hue ${want.toFixed(1)} became ${got.toFixed(1)}`);
  }
});

test("the four teams that used to change: teal, blue, light blue, green", () => {
  const hex = (id) => "#" + ink(Teams.byId(id)).map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
  assert.deepEqual(["mercedes", "redbull", "williams", "astonmartin"].map(hex), ["#00b4ab", "#436dbf", "#6e92ff", "#337a72"]);
});

test("no two teams move closer together than the closest distinct pair is today", () => {
  // Haas and Racing Bulls share a white already (0.2 apart), so each pair is held to its own raw distance, and a
  // pair that was far apart to the closest pair a viewer can tell apart today (Haas and Cadillac, about 6.2).
  const L = Teams.LIST, raw = [], now = [];
  L.forEach((a, i) => L.slice(i + 1).forEach((b) => {
    raw.push(dE(a.color, b.color)); now.push([dE(ink(a), ink(b)), `${a.id}/${b.id}`]);
  }));
  const floor = Math.min(...raw.filter((d) => d > 1));
  assert.ok(floor > 6 && floor < 6.5, `the closest distinct raw pair: ${floor}`);
  now.forEach(([d, pair], i) => assert.ok(d >= Math.min(raw[i], floor) - 0.05, `${pair}: ${d.toFixed(2)}, was ${raw[i].toFixed(2)}`));
  const rw = dE(ink(Teams.byId("redbull")), ink(Teams.byId("williams")));
  assert.ok(rw >= dE(Teams.byId("redbull").color, Teams.byId("williams").color), `Red Bull and Williams: ${rw.toFixed(2)}`);
});

test("a near-black team with no usable second colour goes grey; no colour gives null", () => {
  for (const t of [{ color: [0.02, 0.02, 0.02] }, { color: [0.02, 0.02, 0.02], color2: [0.1, 0.1, 0.1] }, { color: [0, 0, 0] }]) {
    const c = ink(t);
    assert.ok(lum(c) >= 0.15 && hueOf(c) === null, JSON.stringify(c));
  }
  assert.deepEqual(ink({ color: [0.159, 0, 0], color2: [1, 1, 1] }), [1, 1, 1], "no channel at 0.16: near-black");
  assert.ok(hueOf(ink({ color: [0.16, 0, 0], color2: [1, 1, 1] })) === 0, "a channel at 0.16: a dark red stays red");
  for (const t of [null, undefined, {}, { id: "x" }]) assert.equal(Teams.ink(t), null);
});

test("no screen draws a team's raw body colour", () => {
  const SCREENS = ["js/ui/results-sheet.js", "js/ui/results-story.js", "js/ui/quali-sheet.js", "js/ui/hud.js", "js/ui/hud-relative.js",
    "js/ui/loading-screen.js", "js/career/experience.js", "js/career/career-ui.js", "js/career/career-setup-ui.js",
    "js/net/lobby-roster.js", "js/race/replay-broadcast.js", "js/race/real-replay.js",
    "js/data/live.js", "js/data/standings.js", "js/data/tab-utils.js", "js/data/telemetry-model.js"];
  // `<team>.color` under any name these files give a team; `.color2` is a swatch's second paint and may stay.
  const RAW = /\b(?:\w*[tT]eam|t|c|car)(?:\?\.|\.)color\b(?!\s*\)?\s*(?:\?|return))/;
  const hits = SCREENS.flatMap((f) => read(f).split("\n").map((l, i) => [l.replace(/\/\/.*$/, "").replace(/\w+\.color2 \|\| \w+\.color\b/g, ""), `${f}:${i + 1}`])
    .filter(([l]) => RAW.test(l)).map(([l, at]) => at + " " + l.trim()));
  if (/\bcolour: c\.color\b/.test(gameSource())) hits.push("js/game.js: the loading grid");
  assert.deepEqual(hits, []);
});

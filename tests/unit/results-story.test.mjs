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

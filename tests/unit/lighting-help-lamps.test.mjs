/* lighting-help-lamps.test.mjs — the lamp numbers the LIGHTING panel tells the
 * player are LightBudget's numbers (#15368). LAMP COUNT said "Solo running always
 * uses all 48" while a phone gets 16 or 24. Each phrase below is built from the
 * budget, so a changed budget fails here until the help text follows.
 *
 * Run: node --test tests/unit/lighting-help-lamps.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const BUDGET = "js/render/shared/light-budget.js";
const KNOBS = "js/lighting/knobs.js";

function load(file) {
  const ctx = vm.createContext({ GLX: { isMobile: false }, Math, Object });
  vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), ctx, { filename: absSrc(file) });
  return ctx;
}
const B = vm.runInContext("LightBudget", load(BUDGET));
const DEFS = vm.runInContext("LightKnobs.TUNE_DEFS", load(KNOBS));
const knob = (id) => {
  const d = DEFS.find((t) => t.id === id);
  assert.ok(d, `${KNOBS}: no knob "${id}"`);
  return d;
};
function says(id, phrases) {
  const { help, label } = knob(id);
  assert.deepEqual(phrases.filter((p) => !help.includes(p)), [], `${label} help must say these (${BUDGET}); it says: ${help}`);
}
/** Every number in the text that reads as a lamp or slot count is a budget number. */
function onlyBudgetNumbers(id, allowed) {
  const { help, label } = knob(id);
  const stray = [...help.matchAll(/\b\d{2,}\b/g)].map((m) => +m[0]).filter((n) => !allowed.includes(n));
  assert.deepEqual(stray, [], `${label} help names a lamp count that is not in ${BUDGET}`);
}

test("LAMP COUNT help states the desktop, phone and 16-slot budgets", () => {
  says("lampCull", [
    `${B.MAX} slots on most desktops`,
    `A phone never lights more than ${B.MOBILE}`,
    `only ${B.LITE} slots`,
  ]);
  onlyBudgetNumbers("lampCull", [B.MAX, B.MOBILE, B.LITE]);
});

test("LAMP COUNT has no effect at the lite slot count, as its help says", () => {
  // lampCap takes min(slider, slots): the slider can only bite below the slot count.
  assert.ok(knob("lampCull").min >= B.LITE, "the slider now reaches below the lite slot count: the help's \"no effect\" is false");
  says("lampCull", ["this slider has no effect"]);
});

test("TAIL-LIGHT EMIT help states the tail reserve and both phone budgets", () => {
  says("tailLightEmit", [`up to ${B.TAIL_RESERVE} of its ${B.LITE} with three.js`, `of ${B.MOBILE} with the other renderers`]);
  onlyBudgetNumbers("tailLightEmit", [B.LITE, B.MOBILE]);
});

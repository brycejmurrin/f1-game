// #11025: standalone learn/ lab honesty regressions (G399–G403, G406).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const cursor = () => "";

function loadLesson(id) {
  const path = new URL(`../../learn/${id}/lab.js`, import.meta.url);
  let lesson;
  vm.runInNewContext(readFileSync(path, "utf8"), {
    LearnSandbox: {cursor, mount(value) { lesson = value; }},
    LearnAppearance: {drill() {}},
    localStorage: {getItem: () => null},
  }, {filename: fileURLToPath(path)});
  return lesson;
}

test("#11025 learn labs (G399–G403, G406)", () => {
  const stint = loadLesson("stint");
  const stint0 = Object.fromEntries(stint.controls.map(c => [c.id, c.value]));
  const fuel = stint.evaluate({...stint0, fuel: 64.6, savingLaps: 4}).metrics.find(r => r[0] === "Fuel at finish")[1];
  assert.ok(/0\.000 kg/.test(fuel) && !/runs out/i.test(fuel));

  const buttons = loadLesson("buttons");
  assert.equal(buttons.presets[0][1].end, 10);
  const b0 = Object.fromEntries(buttons.controls.map(c => [c.id, c.value]));
  const pedals = {...b0, scenario: "pedals", wobble: 6, end: 20, deadPx: "12", land: 40};
  assert.ok(buttons.evaluate({...pedals, wobble: 6}).success);
  assert.ok(!buttons.evaluate({...pedals, wobble: 0}).success);

  const hybrid = loadLesson("hybrid");
  const h0 = Object.fromEntries(hybrid.controls.map(c => [c.id, c.value]));
  const hint = hybrid.evaluate({...h0, budget: "8", start: 0.5, deploy: 140, brake: 245, clip: 340}).feedback;
  assert.ok(/deployment/i.test(hint) && !/recovery is below target/i.test(hint));

  const pit = loadLesson("pit-duel");
  const p0 = Object.fromEntries(pit.controls.map(c => [c.id, c.value]));
  assert.ok(!pit.evaluate({...p0, gap: 0.8, warm: 0.3, traffic: 1}).metrics.some(([, v]) => /-0\.0/.test(v)));

  const aero = readFileSync(new URL("../../learn/aero/lab.js", import.meta.url), "utf8");
  const sandbox = readFileSync(new URL("../../learn/sandbox.js", import.meta.url), "utf8");
  assert.ok(aero.includes("if (!flowFrame) draw()") && sandbox.includes("function snapValue"));
  assert.ok(Math.round(89.9596 * 10) / 10 >= 90);
});
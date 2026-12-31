/* team-parts-conflict.test.mjs — #5044: fitting a part in a save-conflicted career
 * mutated the live fitted build (getTeamParts returned c.fitted itself) while the save
 * was refused, so the garage showed a part that was never saved.
 * Run: node --test tests/unit/team-parts-conflict.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { symbolSource, GAME_REL } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

function load(conflicted) {
  const bag = { fitted: { aero: "a1", ers: "e1" } };
  let saves = 0;
  const ctx = vm.createContext({ bag, careerFitted: () => bag, setupTrialSession: null, RealRace: { isWatch: () => false }, store: { get: () => ({}), set() {} },
    Career: { conflicted: () => conflicted, save: () => { saves++; } } });
  vm.runInContext(symbolSource("function getTeamParts(teamId)") + "\n" + symbolSource("function saveTeamParts(teamId, parts)")
    + "\nglobalThis.get = getTeamParts; globalThis.save = saveTeamParts;", ctx, { filename: absSrc(GAME_REL) });
  return { ctx, bag, saves: () => saves };
}

test("#5044: a conflicted career refuses the fit and the live build is untouched", () => {
  const h = load(true);
  const p = h.ctx.get("custom");
  p.aero = "a2";   // what js/garage/setup-sheet.js does before it saves
  assert.equal(h.bag.fitted.aero, "a1", "the edit is on a copy");
  assert.equal(h.ctx.save("custom", p), false, "the refusal is reported, so the sheet plays reject, not the fit blip");
  assert.equal(h.bag.fitted.aero, "a1");
  assert.equal(h.saves(), 0);
});

test("#5044: an ordinary career fit still saves", () => {
  const h = load(false);
  const p = h.ctx.get("custom"); p.aero = "a2";
  assert.equal(h.ctx.save("custom", p), true);
  assert.equal(h.bag.fitted.aero, "a2");
  assert.equal(h.saves(), 1);
});

test("#13578: a running PRE-SEASON TEST's new-era build is what getTeamParts returns", () => {
  const h = load(false);
  h.ctx.setupTrialSession = { partsFor: (id) => (id === "custom" ? { aero: "legal", ers: "e1" } : null) };
  assert.equal(h.ctx.get("custom").aero, "legal", "the trial's parts win while it runs");
  h.ctx.setupTrialSession = { partsFor: () => null };
  assert.equal(h.ctx.get("custom").aero, "a1", "no trial parts: the career build comes back");
});

test("free-play class fits survive model changes and leave the fixed daily and other teams alone", () => {
  const data = new Map();
  const ctx = vm.createContext({
    garageBuild: { model: "" }, teamIdx: 0, Teams: { LIST: [{ id: "ferrari" }, { id: "mercedes" }] },
    careerFitted: () => null, classOn: () => true, setupTrialSession: null, RealRace: { isWatch: () => false },
    store: { get: (k, d) => data.get(k) ?? d, set: (k, v) => data.set(k, v) },
    Parts: { getFactorySetup: () => ({ aero: "factory" }) }
  });
  vm.runInContext(["function partsOwner(teamId)", "function getTeamParts(teamId)", "function saveTeamParts(teamId, parts)"]
    .map(s => symbolSource(s)).join("\n"), ctx, { filename: absSrc(GAME_REL) });
  for (const id of ["", "F2", "F3", "GT"]) {
    ctx.garageBuild.model = id;
    assert.equal(ctx.getTeamParts("ferrari").aero, "factory");
    ctx.saveTeamParts("ferrari", { aero: id || "F1" });
  }
  for (const id of ["F2", "F3", "GT", ""]) {
    ctx.garageBuild.model = id;
    assert.equal(ctx.getTeamParts("ferrari").aero, id || "F1");
    assert.equal(ctx.getTeamParts("mercedes").aero, "factory");
  }
  // Outside solo free play (Time Trial, championships, daily, netplay: classOn() false) the
  // F1 set is read AND saved; the class set is untouched (#12672 pick A).
  ctx.garageBuild.model = "GT";
  ctx.classOn = () => false;
  assert.equal(ctx.getTeamParts("ferrari").aero, "F1");
  ctx.saveTeamParts("ferrari", { aero: "tt" });
  assert.equal(data.get("parts.GT_ferrari").aero, "GT", "a Time Trial fit never writes the class set");
  assert.equal(data.get("parts.ferrari").aero, "tt");
});

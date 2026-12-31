/* garage-share-class-vm.test.mjs — #14618: a garage opened by a share link or an imported code is free play
 * when the title still carries the Time Trial or season the player backed out of, so it shows the picked class.
 * The whole game in the VM: classOn() (js/game.js) is read through the player car's class handling.
 *
 * Run: node --test tests/unit/garage-share-class-vm.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import vm from "node:vm";
import { handling } from "../../car-studio/handling.mjs";

const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
let g = null, G = null, code = "";
const made = new Map();   // the Files page's controls, by the id the code gives them
before(async () => {
  g = await createGame({ track: "monza" });
  G = g.G;
  Object.assign(g.ctx, { btoa, atob });   // the codes are base64url; the VM has no browser globals for it
  await g.race("monza");   // a built player car, so recomputePlayerMods() reads the class
  G.quitToMenu(); g.flushTimers(true);
  G.setupCam.raceModel = () => ({ drive: handling.F2 });   // the F2 pick
  G.buildSelect = () => {};   // the picker's cards need a real DOM; its doors and BACK do not
  const shared = vm.runInContext('ShareCode.encode("setup", { team: "mercedes", tune: SetupTune.get("mercedes") })', g.ctx);
  assert.ok(shared.ok, "a real setup code");
  code = shared.code;
  // The VM's getElementById invents every id, which reads as "already mounted".
  const doc = g.ctx.document, byId = doc.getElementById, createElement = doc.createElement;
  doc.getElementById = (id) => (id === "pm-files-nav" ? null : byId(id));
  const els = [];
  doc.createElement = (tag) => { const el = createElement(tag); els.push(el); return el; };
  assert.ok(await vm.runInContext("SettingsExport.ready()", g.ctx), "the Files page body loaded");
  vm.runInContext("SettingsExportBody", g.ctx).create(G);
  doc.getElementById = byId; doc.createElement = createElement;
  for (const el of els) if (el.id) made.set(el.id, el);
  assert.equal(typeof made.get("pm-share-code-import")?.onclick, "function", "the Files page built its import button");
});
after(() => { if (g) g.close(); });

const shown = () => { G.recomputePlayerMods(); return G.player.tyreBaseMods.drive ? "F2" : "F1"; };
const opened = () => g.settle(() => { g.flushTimers(); return !G.$("carsetup").hidden; });
const title = () => {
  G.$("carsetup").hidden = true; G.$("select").hidden = true; G.els.overlay.hidden = false;
  g.ctx.location.hash = "";
};
const back = () => { G.els.selBack.onclick(); g.flushTimers(true); };
const DOORS = {
  // The picker's BACK re-reads a link that was deferred while the picker was up (consumeGhostHash).
  "a share link": () => { g.ctx.location.hash = "#share=" + code; back(); },
  "an imported code": () => {
    G.$("mb-settings").onclick();
    made.get("pm-share-code-in").value = code;
    made.get("pm-share-code-import").onclick();
  },
};
// The title door that was opened and left. The season door opens its picker or the calendar; both leave by BACK.
const MODES = { "Time Trial": "mb-tt", "a season": "mb-season" };

for (const [via, open] of Object.entries(DOORS)) {
  for (const [name, door] of Object.entries(MODES)) {
    test(`after backing out of ${name}, ${via} opens the garage on the picked class`, async () => {
      title();
      G.$(door).onclick(); g.flushTimers(true);
      back();
      assert.equal(G.state, "menu");
      assert.equal(shown(), "F1", "precondition: the title still carries the mode that was left");
      open();
      assert.ok(await opened(), "the garage opened");
      assert.equal(shown(), "F2");
      assert.deepEqual([G.flow, G.session], ["gp", "race"]);
    });
  }

  test(`free play: ${via} writes no mode, so the prebuilt car is kept`, async () => {
    title();
    G.flow = "gp"; G.session = "race";
    const flow = Object.getOwnPropertyDescriptor(G, "flow");
    let writes = 0;   // any flow write frees every preview car (Career.engage, #14613)
    Object.defineProperty(G, "flow", { ...flow, set(v) { writes++; flow.set.call(G, v); } });
    try {
      open();
      assert.ok(await opened(), "the garage opened");
      assert.equal(writes, 0);
      assert.equal(shown(), "F2");
    } finally { Object.defineProperty(G, "flow", flow); }
  });
}

// #15390 U11: the share link's selectTeam (title-flow.js). Without it the garage opens on the title's team.
test("a share link opens the garage on the link's team, not the one the title carried", async () => {
  title();
  G.flow = "gp"; G.session = "race";
  const teams = vm.runInContext("Teams.LIST.map((t) => t.id)", g.ctx);
  const mercedes = teams.indexOf("mercedes");
  G.teamIdx = (mercedes + 1) % teams.length;
  assert.notEqual(teams[G.teamIdx], "mercedes", "precondition: another team is picked");
  DOORS["a share link"]();
  assert.ok(await opened(), "the garage opened");
  assert.equal(teams[G.teamIdx], "mercedes");
});

test("a code imported from a paused season race keeps the season and its F1 car", async () => {
  title();
  G.flow = "gp"; G.session = "race";
  await g.race("monza");
  G.flow = "season";
  G.cmd.pause(true, "test");
  assert.notEqual(G.state, "menu");
  DOORS["an imported code"]();
  assert.ok(await opened(), "the garage opened");
  assert.deepEqual([G.flow, G.session, shown()], ["season", "race", "F1"]);
  G.quitToMenu(); g.flushTimers(true);
});

test("a code imported while a career is live keeps the career and its F1 car", async () => {
  title();
  G.flow = "career"; G.session = "race";
  DOORS["an imported code"]();
  assert.ok(await opened(), "the garage opened");
  assert.deepEqual([G.flow, G.session, shown()], ["career", "race", "F1"]);
  G.flow = "gp";
});

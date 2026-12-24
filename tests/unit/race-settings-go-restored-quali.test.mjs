/* race-settings-go-restored-quali.test.mjs — RACE SETTINGS' GO after a reload with a stored driven qualifying (#14640).
 * A fresh boot has no G.cars, so quali.results() cannot match the stored order and GO read START QUALIFYING for a
 * session already driven. The reload here is a second game VM booted on the first one's storage.
 * Run: node --test tests/unit/race-settings-go-restored-quali.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import vm from "node:vm";

const { createGame, settle } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");

async function boot(storage) {
  let model = null, intros = 0;
  const onSandbox = (sandbox) => { for (const [k, v] of storage) sandbox.localStorage.setItem(k, v); };
  const g = await createGame({ carMeshes: false, onSandbox, onEval(f, ctx) {
    // The garage-out needs rendered frames; what GO hands it (the real startRace) runs at once instead.
    if (f === "js/race/race-settings.js") {
      const rs = ctx.RaceSettings, raceIntro = (go, sheet) => { intros++; sheet.hidden = true; go(); };
      ctx.RaceSettings = Object.freeze(Object.assign({}, rs, { create: (G, deps) => rs.create(G, Object.assign({}, deps, { raceIntro })) }));
    }
    if (f !== "js/race/quali-model.js") return;
    const mod = ctx.Quali;
    ctx.Quali = Object.freeze(Object.assign({}, mod, { create() { return (model = mod.create.apply(this, arguments)); } }));
  } });
  g.apex.headless(true);
  const $ = (id) => g.sandbox.document.getElementById(id);
  const label = () => { g.G.openRaceSettings("select"); return $("rs-go").textContent; };
  return { g, G: g.G, $, label, model: () => model, intros: () => intros, S: vm.runInContext("SeasonCal", g.ctx) };
}

function newSeason({ G, S }, config) {
  G.flow = "season"; G.session = "race";
  G.season = S.applyConfig(Object.assign(S.fresh(), { quali: true, trackIds: ["monza", "spa"] }, config)).season;
  G.trackIdx = S.trackIndex(0);
}

/** Boot, open qualifying through GO, record a driven pole; returns what storage then holds and the order. */
async function driveQualifying(mode) {
  const a = await boot([]);
  try {
    const { g, G, $, label, model } = a;
    if (mode === "career") g.apex.career({ teamId: "haas", seed: 42 });
    else newSeason(a);
    assert.equal(label(), "START QUALIFYING", "nothing stored: GO opens qualifying");
    $("rs-go").onclick();
    assert.ok(await settle(() => G.session === "quali" && !$("quali").hidden, 8000), "the sheet opened");
    const pole = Math.min(...model().rows().filter((r) => r.t > 0).map((r) => r.t));
    model().simulate(+(pole - 1.234).toFixed(3));   // the player's driven lap
    assert.equal(G.season.qualiOrder[0].human, true, "the driven pole persisted");
    const ls = g.sandbox.localStorage;
    return {
      saved: Array.from({ length: ls.length }, (_, i) => ls.key(i)).map((k) => [k, ls.getItem(k)]),
      driven: Array.from(G.season.qualiOrder, (r) => r.id),
    };
  } finally { a.g.close(); }
}

for (const mode of ["season", "career"]) {
  test(`${mode}: after a reload GO reads START RACE and starts it from the driven order`, async () => {
    const { saved, driven } = await driveQualifying(mode);
    const b = await boot(saved);
    try {
      const { G, $, label, S } = b;
      assert.equal(G.cars.length, 0, "a fresh boot has no field yet");
      if (mode === "career") G.openCareer();
      else { G.flow = "season"; G.session = "race"; G.season = S.load(); G.trackIdx = S.trackIndex(0); }

      // Another weekend's order: startRace() would refuse it and open qualifying, so GO says so.
      const s = G.season;
      for (const [key, other] of [["qualiTrack", "spa"], ["qualiMode", "career:myteam:2"], ["qualiSeat", "nobody:0|nobody"]]) {
        const own = s[key];
        assert.ok(own, key + " is stamped");
        s[key] = other;
        assert.equal(label(), "START QUALIFYING", "a foreign " + key);
        s[key] = own;
      }

      assert.equal(label(), "START RACE");
      $("rs-go").onclick();
      assert.ok(await settle(() => G.cars.length && (G.state === "count" || G.state === "race"), 8000), "the race started");
      assert.equal(b.intros(), 1, "GO took the race route, not qualifying's");
      assert.equal(G.session, "race");
      assert.ok($("quali").hidden, "no qualifying sheet on the way");
      const grid = Array.from(G.cars).sort((x, y) => y.prog - x.prog).map((c) => c.driverId);
      assert.deepEqual(grid, driven, "the grid is the driven order");
    } finally { b.g.close(); }
  });
}

test("a sprint weekend with nothing stored keeps the sprint name", async () => {
  const a = await boot([]);
  try {
    newSeason(a, { sprint: true });
    assert.equal(a.label(), "START SPRINT QUALIFYING");
  } finally { a.g.close(); }
});

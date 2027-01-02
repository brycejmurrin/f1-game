/* pit-wall-trace-vm.test.mjs — PIN (#7930 member 1, #7506 phases 1 and 8): what the AI pit wall does with a seeded
 * 22-car field, in four scenarios, in the Node VM (tools/lib/game-vm.cjs). Nothing here reads a rule number: it records
 * the DECISIONS the field makes (compound fitted, stop count, lap of each stop, plan on the grid) and pins them, so
 * #7506 phases 9 and 10 (AiPitWall carved out of pit-lane.js, `pitPlan` in CarFields.RESETS) must leave the trace
 * byte-identical unless the PR names the diff. Scenarios: dry, wet, a safety car, a red flag. The player car is handed to the AI
 * (a still human retires and ends the run); the trace is all 22 cars at fixed sim-time checkpoints on a high-wear
 * circuit (redbull), where the plan's first stop falls at lap 5.
 * Not a behaviour claim: a changed digest is a prompt to read the diff, never a reason to widen anything.
 * Re-bless: PIT_TRACE_PRINT=1 node --test tests/unit/pit-wall-trace-vm.test.mjs prints the new GOLDEN digests.
 * Run: node --test tests/unit/pit-wall-trace-vm.test.mjs   (~2 min, four boots)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const LAPS = 10;
const CHECKPOINTS = [120, 240, 360, 480];   // sim seconds after the lights

function snap(G) {
  return G.cars.map((c) => ({
    code: c.code,
    plan: c.pitPlan ? { seq: c.pitPlan.seq, stops: c.pitPlan.stops } : null,
    fitted: (c.tyreLog || []).map((e) => e && e.code),
    stops: c.pitStops | 0,
    state: c.pitState || "none",
    next: c.pitNext == null ? null : c.pitNext,
    lap: c.lap,
    retired: !!c.retired,
  }));
}

/** One scenario -> the trace: a snapshot at each checkpoint. `act(g, t)` runs once per checkpoint BEFORE stepping on. */
async function trace(weather, act) {
  const g = await createGame({ track: "redbull", carMeshes: false, storage: { tyreWear: "real" }, search: "?seed=1" });
  try {
    await g.race("redbull", "day", weather, { laps: LAPS });
    const { apex: a, G } = g;
    a.headless(true); G.player.human = false; a.caution(true); a.go();   // the player car is handed to the AI: a still human retires and ends the run
    const out = []; let t = 0;
    for (const cp of CHECKPOINTS) {
      if (act) act(g, cp);
      if (G.state === "count") a.go();   // a red-flag restart re-arms the lights
      g.step((cp - t) * 60); t = cp;
      out.push({ t: cp, level: G.cautionLevel ? G.cautionLevel() : null, cars: snap(G) });
    }
    return out;
  } finally { g.close(); }
}

const SCENARIOS = {
  dry: { weather: "dry", act: null },
  wet: { weather: "wet", act: null },
  "safety car": { weather: "dry", act: (g, cp) => { if (cp === 240) g.apex.caution({ force: 3, cause: "pin" }); if (cp === 360) g.apex.caution({ force: 0 }); } },
  "red flag": { weather: "dry", act: (g, cp) => { if (cp === 240) g.apex.redFlag(); } },
};

const digest = (o) => crypto.createHash("sha256").update(JSON.stringify(o)).digest("hex").slice(0, 16);

// Blessed on the tip. A phase 9/10 PR that changes one names the intended diff in its body.
const GOLDEN = {
  // #15216 (PIT_TRACE_PRINT=1): wet and rain grip fall, braking takes the whole grip loss and a wet launch spins, so only wet moves:
  // wet 1f2b0e8a8343dee2 before; dry, safety car and red flag held.
  // #15215 (Bryce pick A on #7148, PIT_TRACE_PRINT=1): the AI wing's top-speed cost (AiDrive.wingDrag) moves lap pace, so all four move:
  // dry a0515845c9a57fc0, wet 4c153cc3512d1c60, safety car 67d4a3e58e5dbc29, red flag 71acb9f2e7441478 before.
  // #15105 (PIT_TRACE_PRINT=1): ERS and overtake no longer carry an AI car over its traffic cap, which moves traffic and pit timing:
  // dry 6255577dad912032, wet 1f5b94fb867036d4, safety car f897bc7d67fc14e6 before; red flag held.
  // #14966 (PIT_TRACE_PRINT=1): the AI traffic cap holds through X-mode, which moves traffic and pit timing, so all four move:
  // dry b6df23a2942a5947, wet d37d6207350075a7, safety car 0892aa447f554513, red flag 7c5f7add7461dc50 before (the tip's
  // values, #14895 included; recorded on the sync onto bbc36b91). At 480 s: dry 4 cars have stopped once, wet 1, the others 0.
  // #14132 (PR #14294, PIT_TRACE_PRINT=1): the grip split 22/1.3 -> 18.25/1.88 moves lap pace, so all four move: dry
  // 9a15b9a1965da94b, wet 8233ba64eda93cd9, safety car 09139de5becf868b, red flag 87bf8f7337af4aac before. At 480 s: dry 6
  // cars have stopped once, wet 1, safety car 0, red flag 0.
  // All four re-blessed on the sync of #8151 (Bryce pick A, DOWNFORCE 1.3, c7334290176) onto f73f2079 (PIT_TRACE_PRINT=1):
  // speed-keyed downforce moves lap pace and pit timing; red flag reads the same as #8151 before the sync.
  // Tick-start rival acceleration changes passing traffic and the 480 s pit timing for LEC, PIA and OCO.
  // #7798 homing on that tree (PIT_TRACE_PRINT=1): dry and wet moved, safety car and red flag held.
  // dry c5dc4eff149e5bac → a9e57c688d51c3d1: at 480 s LEC SM/1 → S/0 and PIA M/0 → MS/1.
  // wet f57cab077cfcb06c → 43e34a0fa7346453: the 480 s fitted row is still all inters, so an earlier checkpoint moved.
  // #8151 39a1c712 (no AI yield to a car alongside that queues on it): dry 0f5f51886b70a335 → 86493e3cfe9e88d4; wet, safety car, red flag held.
  // #8470 (Bryce pick A, c7393057657: pathK through linked fast esses + the lag-aware on-line test; PIT_TRACE_PRINT=1):
  // all four move. Red Bull's lap is ~0.7 s quicker, so the fixed 120-480 s checkpoints land at different points in
  // each lap and stint. At 480 s: dry 8 cars have stopped once, wet 3, safety car 1, red flag 0.
  // #7930 m11r3 (a pull-aside waits for a corridor plan scored for the current blocker; PIT_TRACE_PRINT=1): all four
  // move. Passing traffic changes who is where at the 120-480 s checkpoints, so the pit-timing digest changes.
  // #12433 (PR #12675): an AI car in a wake loses grip off its wings only (PlayerForces.wakeAeroGrip), not off its whole grip; clear air is bit-identical (DirtyAir.mul returns 1, the old expression runs), so the field moves only through cars inside a wake (PIT_TRACE_PRINT=1): all four move; passing traffic changes who is where at the 120-480 s checkpoints.
  // #13751 (PR #13752): curated-turn kerbs on 21 circuits move the AI line through the new kerb quads (PIT_TRACE_PRINT=1): dry and wet move; safety car and red flag held.
  // #14132 AI retune (PIT_TRACE_PRINT=1): the on-line rule for a car that crossed the line, AI_WING_GRIP 0.08 and EASY 0.959 / 0.95.
  // #14895 R1 (PR #14908): the pit loss is priced as driven, 21.2 -> 24.8 s here, so three one-stop plans swap order: LEC and
  // PIA SM -> MS, HAM MS -> SM. Dry 9ec941218f631947 (at 480 s RUS, NOR, VER, HAD, GAS, SAI and ALO also differ in pit state or
  // lap; 4 cars have stopped, before and after), safety car a402c0d1eee4ec28, red flag 79b28b4f860ebed4 before; wet held. With
  // the old loss put back all four old digests return, so the player-only lives of R3 do not reach an AI plan.
  dry: "acb79f4499f238b9",
  // #10588 TR7: intermediates leave the blanket at 60 C, so the wet stint
  // moves. The 480 s row is still all inters; three cars have stopped once.
  // #11720 T1 (digest-only): the AI inter/wet class records lost their dead `mods`, and snap() hashes
  // c.pitPlan.seq (class records), so 703d1c310b715947 moved; no js/ code read those mods during the race.
  // #15548 (PR #15740, Bryce pick A, PIT_TRACE_PRINT=1): AI cars leave up to 0.10 s more room on wet roads and in fog. Wet 1f2b0e8a8343dee2
  // before: HUL is on lap 2 instead of 1 at 120 s and ALO is in the pit lane at 480 s; dry, safety car and red flag held.
  // #15216 on top of #15548 (PIT_TRACE_PRINT=1): both move wet, 3d55a1403f02d937 -> cd64cc5aeed0dd91; dry, safety car and red flag held.
  wet: "cd64cc5aeed0dd91",
  // #13593 SC restart skill (PIT_TRACE_PRINT=1): 2a7f8d6c13fa8a03 → 09139de5becf868b.
  // At 240 s ALO is on lap 3 instead of 2 (unlap / restart pace); compounds, stops and plans hold.
  // #16707 (PR #16710, PIT_TRACE_PRINT=1): after the safety car the field holds its places until each car crosses the line, so
  // cars stay close to each other for longer. a8c7d299ab4417a3 before. One row moves: at 480 s ALO has stopped (M/0 -> MS/1).
  // Run to the flag, ALO's stop is an undercut on lap 4, one lap early, and STR covers it on lap 5; the other 20 still stop to plan
  // on lap 5. One stop each, as before. Dry, wet and red flag held.
  // #16723 (PR #16730, PIT_TRACE_PRINT=1): rivals no longer attack while held to the line, so that traffic is gone and the digest is
  // back at its value from before #16707. c1280cfd25774556 before. One row moves: at 480 s ALO has not stopped (MS/1 -> M/0). Run to
  // the flag, ALO stops to plan on lap 5, not in an undercut on lap 4, so all 22 stop once, on lap 5. Dry, wet and red flag held.
  "safety car": "a8c7d299ab4417a3",
  // #16706 (PIT_TRACE_PRINT=1): every car now leaves the red on a free second set (FIA 2026 SR B5.14.4), so the fitted sets move,
  // 7c5f7add7461dc50 before; stops hold at 480 s, and dry, wet and safety car held.
  "red flag": "45269424e25efdc1",
};

for (const [name, sc] of Object.entries(SCENARIOS)) {
  test(`pit wall trace, ${name}: seeded field is reproducible and matches the pin`, async () => {
    const a = await trace(sc.weather, sc.act);
    const b = await trace(sc.weather, sc.act);
    assert.equal(digest(a), digest(b), `${name}: the same seed must replay byte-identically`);
    const last = a[a.length - 1];
    assert.ok(last.cars.length >= 20, "anti-vacuity: the whole field is in the trace");
    assert.ok(a.some((p) => p.cars.some((c) => c.plan && c.plan.stops > 0)), "anti-vacuity: the field planned stops");
    if (process.env.PIT_TRACE_PRINT) console.log(`PIT_TRACE ${JSON.stringify(name)}: ${JSON.stringify(digest(a))}`, JSON.stringify(last.cars.map((c) => c.fitted.join("") + "/" + c.stops)));
    assert.equal(digest(a), GOLDEN[name], `${name}: AI pit-wall trace changed — read the diff (re-bless with PIT_TRACE_PRINT=1)`);
  });
}

/* thumb-drill-retry-vm.test.mjs — in the Vegas Thumb Drill, R and RETRY LAP go to the drill's own start, not to the
 * player's saved point; the pause menu's RESTORE STARTING POINT still goes to the saved point (#14627).
 * The real game in the Node VM, through the player's own controls.
 *
 * Run: node --test tests/unit/thumb-drill-retry-vm.test.mjs
 */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { bootLazy } from "../helpers/drill-boot.mjs";

let g = null, TD = null, Input = null, G = null, clock = 0;
const pump = (n) => { for (let i = 0; i < n; i++) g.pumpFrame(clock += 50); };
const el = (id) => g.sandbox.document.getElementById(id);
const at = () => ({ t: G.raceT, s: G.player.s });
const total = () => G.track.total;
const gap = (a, b) => { const d = Math.abs(a - b) % total(); return Math.min(d, total() - d); };
const near = (p, what) => assert.ok(Math.abs(G.raceT - p.t) < 0.3 && gap(G.player.s, p.s) < 20,
  `${what}: ${JSON.stringify(at())} vs ${JSON.stringify(p)}`);
const pressR = () => { Input.remoteEvent("recover"); pump(1); };   // the action of keyboard R and RECOVER CAR
const pressRetryLap = () => { el("td-retry").onclick(); pump(1); };

/** Launch, and wait for the drill's checkpoint. Returns where it is. */
async function launch() {
  if (G.state !== "menu") G.quitToMenu();
  const old = G.player;
  assert.equal(TD.launch(G), true);
  assert.ok(await g.settle(() => G.player && G.player !== old && G.state === "count", 6000), "the grid is built");
  for (let i = 0; i < 200 && !TD.state().marked; i++) pump(1);
  assert.equal(TD.state().marked, true);
  return at();
}

// One game per test: the VM's cancelAnimationFrame is a no-op, so a stopped drill's frame loop would go on into the next.
beforeEach(async () => {
  g = await bootLazy({ track: "vegas" }, ["js/ui/thumb-trainer.js", "js/learn-drills/registry.js", "js/learn-drills/thumb-drill.js"]);
  ({ TD, Input } = vm.runInContext("({ TD: ThumbDrill, Input })", g.ctx));
  G = g.G;
  clock = g.sandbox.performance.now();
});
afterEach(() => { TD?.stop(); g?.close(); });

test("after SAVE STARTING POINT, R and RETRY LAP go to the drill's start and RESTORE to the saved point", async () => {
  const start = await launch();
  pump(60);
  el("pm-practice-set").onclick();
  const saved = at();
  assert.ok(saved.t > start.t + 1 && gap(saved.s, start.s) > 40, "the saved point is well past the drill's start");
  pump(40);
  pressRetryLap();
  near(start, "RETRY LAP");
  pump(40);
  pressR();
  near(start, "R");
  pump(40);
  el("pm-practice-retry").onclick();
  near(saved, "RESTORE STARTING POINT");
});

for (const rewind of [false, true]) test(`a point saved on the run-up${rewind ? " after a REWIND" : ""} survives the line: the drill does not checkpoint over it`, async () => {
  const start = await launch();
  pump(40);
  if (rewind) {
    const t = G.raceT;
    el("pm-practice-rewind").onclick();
    assert.ok(G.raceT < t - 0.5, "REWIND went back");
    pump(20);
  }
  el("pm-practice-set").onclick();
  const saved = at();
  pump(2);
  assert.ok(G.player.s > total() / 2, "still on the run-up, before the line: " + G.player.s);
  g.apex.jump(0.995, 55, 0);   // 31 m short of the line
  for (let i = 0; i < 100 && G.player.s > total() / 2; i++) pump(1);
  assert.ok(G.player.s < total() / 2, "over the line");
  pump(4);
  el("pm-practice-retry").onclick();
  near(saved, "RESTORE STARTING POINT");
  pump(2);
  pressRetryLap();
  near(start, "RETRY LAP");
});

test("the drill's start moves to the first line crossed, and R follows it past a later save", async () => {
  const runUp = await launch();
  g.apex.jump(0.995, 55, 0);
  for (let i = 0; i < 100 && G.player.s > total() / 2; i++) pump(1);
  const line = at();
  assert.ok(line.s < 20 && gap(line.s, runUp.s) > 200, "at the line: " + line.s);
  pump(40);
  el("pm-practice-set").onclick();
  const saved = at();
  assert.ok(gap(saved.s, line.s) > 40, "the saved point is past the line");
  pump(40);
  pressR();
  near(line, "R");
  pump(40);
  pressRetryLap();
  near(line, "RETRY LAP");
});

test("a DrillRegistry pin that outlives its drill does not take R from the saved point", async () => {
  await launch();
  assert.ok(G.coach.mark({ drill: true }), "a pin as DrillRegistry makes it: no recover");
  pump(20);
  el("pm-practice-set").onclick();
  const saved = at();
  pump(40);
  pressR();
  near(saved, "R");   // game.js passes drill: false here, no registry drill is active
});

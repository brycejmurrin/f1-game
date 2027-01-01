/* manual-recover-log-vm.test.mjs — RECOVER logs "manual recover" only when it recovers (#12688 R4).
 *
 * update() (js/game.js) logged "manual recover" after every RECOVER press, even one playerForces.recoverBlocked()
 * refused (pit lane or box) or coach.retry() took, so a "recover did nothing" triage read a recovery that never
 * happened. Pinned against the real game.js in the game-vm harness: a press in the pit lane leaves no
 * "manual recover" row and leaves the refused row; a press on track leaves the "manual recover" row.
 *
 * Run: node --test tests/unit/manual-recover-log-vm.test.mjs
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

let g = null;
before(async () => {
  g = await createGame({ storage: { trackId: "monza" } });
  await g.race("monza");
  g.apex.jump(0.1, 55, 0);
  g.apex.setInput({ throttle: true });
  g.step(120);
});
after(() => { if (g) g.close(); });

// The game-namespace rows a RECOVER press adds to the Log ring (since the given record id).
const lastId = () => { const r = g.ctx.Log.records(); return r.length ? r[r.length - 1].id : 0; };
const gameRows = (since) => g.ctx.Log.records({ ns: "game", since }).map((r) => r.msg);
function pressRecover() {
  const since = lastId();
  vm.runInContext('Input.remoteEvent("recover")', g.ctx);   // the same action as keyboard R / gamepad RECOVER
  g.step(1);
  return gameRows(since);
}

test("RECOVER in the pit lane logs the refusal, not a recovery", () => {
  const p = g.G.player;
  assert.equal(g.G.state, "race");
  const prev = p.pitState;
  p.pitState = "lane";
  let rows;
  try { rows = pressRecover(); } finally { p.pitState = prev; }
  assert.equal(rows.includes("manual recover"), false, `no recovery row in the lane, got ${JSON.stringify(rows)}`);
  assert.ok(rows.includes("manual recover refused: pit"), `the refused row, got ${JSON.stringify(rows)}`);
});

test("RECOVER in the pit lane and in the box tells the player it was refused (#16332)", () => {
  const p = g.G.player, prev = p.pitState;
  let now = vm.runInContext("performance.now()", g.ctx);
  const shown = () => g.ctx.document.getElementById("announce-text").textContent;
  try {
    for (const [state, want] of [["lane", "NO RECOVERY IN PIT LANE"], ["box", "NO RECOVERY IN PIT BOX"]]) {
      p.pitState = state;
      const x = p.x;
      pressRecover();
      assert.ok(Math.abs(p.x - x) < 1, `${state}: still refused, x ${x} -> ${p.x}`);
      p.pitState = prev;
      // The banner drains on rendered frames: the second refusal waits for the first card to go.
      for (let i = 0; i < 400 && !shown().includes(want); i++) g.pumpFrame(now += 1000 / 60);
      assert.ok(shown().includes(want), `${state}: the banner reads ${JSON.stringify(shown())}`);
    }
  } finally { p.pitState = prev; }
});

test("free practice: RECOVER after SAVE STARTING POINT still goes to the saved point (#14513 moves it in LEARN drills only)", () => {
  const p = g.G.player;
  g.G.practice = true;
  assert.equal(g.G.coach.mark(), true);
  const saved = p.prog;
  g.step(60);
  assert.ok(p.prog > saved + 10);
  assert.deepEqual([...pressRecover()], ["manual recover refused: coach retry"]);
  assert.ok(Math.abs(p.prog - saved) < 5, `${p.prog} vs ${saved}`);
  g.G.practice = false;
  g.G.coach.releasePracticeWorlds();
});

test("RECOVER on track logs the recovery", () => {
  const p = g.G.player;
  assert.ok(p.pitState !== "lane" && p.pitState !== "box", `the player is on track, pitState ${p.pitState}`);
  const rows = pressRecover();
  assert.ok(rows.includes("manual recover"), `the recovery row, got ${JSON.stringify(rows)}`);
  assert.equal(rows.some((m) => /refused/.test(m)), false, `no refused row on track, got ${JSON.stringify(rows)}`);
});

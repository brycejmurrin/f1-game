/* overtake-gap-cue-vm.test.mjs — the OVERTAKE button's gap before the Detection Line (#16379 P1).
 *
 * The REAL updateCar on Monza, the real HudReadouts.otCue and the real button text: cars cross the line either
 * side of the 1 s limit, and the last mark shown must match whether Overtake was earned. At every other time
 * the button reads OT and the player pays for no extra traffic scan.
 *
 * Run: node --test tests/unit/overtake-gap-cue-vm.test.mjs
 */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { runInContext } from "node:vm";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");

const V = 55, DT = 1 / 60;
let g, G, a, p, rival, L, det, cue;
before(async () => {
  g = await createGame({ track: "monza", carMeshes: false });
  runInContext(`globalThis.__scans = 0;
    const real = Collide.scanOtAhead;
    Collide.scanOtAhead = function (c) { if (c.isPlayer) __scans++; return real.apply(this, arguments); };`, g.ctx);
});
after(() => g?.close());
beforeEach(async () => {
  await g.race("monza", "day", "dry");
  G = g.G; a = g.apex; p = G.player; L = G.track.total;
  a.headless(true);
  cue = runInContext("HudReadouts.otCue", g.ctx);
  g.ctx.__track = G.track;
  det = runInContext("OvertakeMode.detectS(__track)", g.ctx);
  rival = G.cars.find((c) => c !== p);
  for (const c of G.cars) if (c !== p && c !== rival) c.retired = true;
});

/** Put the player `secs` short of the line on lap 3 with the rival `gap` s up the road. */
function place(secs, gap, lap = 3) {
  a.jump((det - secs * V) / L, V, 0); a.setInput({ steer: 0, throttle: true });
  p.lap = lap; p.prog = (lap - 1) * L + p.s; p.otE = 0; p.otOn = p.otEarned = false; p._otS = p.s; p._otLap = lap;
  hold(gap);
}
/** The rival is pinned: both cars hold V, so the gap is the test's, not the AI's. */
function hold(gap) {
  p.speed = V;
  if (gap == null) { rival.retired = true; return; }
  rival.s = (p.s + gap * V) % L; rival.prog = p.prog + gap * V; rival.lap = p.lap; rival.speed = V; rival.x = p.x;
}
/** Step until `secs` past the line; returns every distinct text with the seconds to the line it first showed at. */
function cross(gap, past = 2, each) {
  const seen = [];
  let after = 0, earned = null;
  for (let i = 0; i < 900 && after < past; i++) {
    hold(typeof gap === "function" ? gap((det - p.s) / V) : gap);
    a.step(DT, 1);
    each?.();
    // updateCar judges the line before it moves the car, so the verdict is the step AFTER the one that crossed.
    if (p.s >= det) { if (after && earned == null) earned = p.otEarned; after += DT; }
    if (!seen.length || seen.at(-1).text !== cue.text) seen.push({ text: cue.text, at: (det - p.s) / V });
  }
  assert.ok(after >= past, "the player crossed the line");
  return { seen, earned, marks: seen.filter((x) => x.text) };
}

test("either side of the limit, the last mark shown matches whether Overtake was earned", () => {
  for (const gap of [0.3, 0.75, 0.9, 0.96, 1.04, 1.1, 1.5, 2.5]) {
    place(6, gap);
    const { seen, earned, marks } = cross(gap);
    assert.equal(earned, gap < 1, `the rule at ${gap} s`);
    assert.ok(marks.length, `a mark showed at ${gap} s`);
    assert.equal(marks.at(-1).text.endsWith("✓"), earned, `${gap} s: last mark "${marks.at(-1).text}", earned ${earned}`);
    assert.match(marks.at(-1).text, /^\d\.\d [✓✗]$/);
    assert.ok(Math.abs(marks[0].at - 4) < 0.3, `opens about 4 s out (${marks[0].at.toFixed(2)})`);
    assert.equal(seen.at(-1).text, "", "and is gone after the line");
  }
});

test("a gap that closes or opens on the way in: the verdict wins, not the earlier mark", () => {
  for (const [from, to] of [[1.4, 0.7], [0.7, 1.4]]) {
    place(6, from);
    const { earned, marks } = cross((t) => (t > 0.03 ? from : to));
    assert.equal(earned, to < 1);
    assert.equal(marks[0].text.endsWith("✓"), from < 1, "the approach showed the other mark");
    assert.equal(marks.at(-1).text.endsWith("✓"), earned);
  }
  // The car ahead leaves (retires): the tick must not stand.
  place(6, 0.7);
  const { earned, marks } = cross((t) => (t > 1 ? 0.7 : null));
  rival.retired = false;
  assert.equal(earned, false);
  assert.equal(marks.at(-1).text, "✗");
});

test("the printed tenth is cut, so 1.0 is never beside a tick", () => {
  place(3, 0.96);
  assert.equal(cross(0.96).marks.at(-1).text, "0.9 ✓");
  place(3, 1.04);
  assert.equal(cross(1.04).marks.at(-1).text, "1.0 ✗");
});

test("the button reads OT at all other times, and the player pays for no scan there", () => {
  place(12, 0.7);
  const before = g.ctx.__scans;
  for (let i = 0; i < 180; i++) { hold(0.7); a.step(DT, 1); assert.equal(cue.text, ""); }
  assert.equal(g.ctx.__scans, before, "no scan outside the window");
  // Clear road: nothing to show, so nothing shows.
  place(6, null);
  assert.equal(cross(null).marks.length, 0, "nobody ahead");
  rival.retired = false;
});

test("nothing shows while Overtake is closed: lap 1, and every caution from the VSC up", () => {
  place(6, 0.7, 1);
  assert.equal(G.otEnabled(), false, "lap 1");
  assert.equal(cross(0.7).marks.length, 0, "lap 1");
  for (const level of [2, 3]) {
    place(3, 0.7);
    hold(0.7); a.step(DT, 1);
    assert.equal(cue.text, "0.7 ✓", "up before the caution");
    G.holdCaution(level, "test"); G.applyCaution({ level });
    hold(0.7); a.step(DT, 1);
    assert.equal(cue.text, "", "level " + level + " clears it");
    G.holdCaution(0, "test"); G.applyCaution({ level: 0 });
  }
});

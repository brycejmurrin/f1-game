// @doc Speed-keyed downforce (#7922, #6563 fix 1, #14132): one v²-keyed lateral mu for player and AI; every corner ref within 0.7-1.45 of OpenF1, slow and fast medians 0.9-1.1, Spoon/Stowe ±10 %.
// The lateral mu is LAT_MAX * (1 + DOWNFORCE * min(1, (v/vTop)^2)), keyed on SPEED only
// (docs/PHYSICS.md §Curvature channels). The AI reads the same DOWNFORCE as the player
// (AiDrive's AI_DF), and a headless solo lap of the fastest scripted car takes Suzuka's
// Spoon and Silverstone's Stowe within ±10 % of the 2025 pole-lap minimums
// (tests/data/corner-speed-refs.json, tools/check/corner-speeds.mjs). Every other ref is
// pinned to a wide 0.7-1.45 band (centreline geometry, not grip, decides the outliers:
// Grand Hotel ~1.4, Maggotts-Becketts ~0.8), and the slow and fast medians to 0.9-1.1 so
// the low/high-speed split cannot invert again (#14132). Lesmo 2 is #14130's geometry.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedLog } from "../helpers/seed-log.mjs";
import { measure, loadRefs } from "../../tools/check/corner-speeds.mjs";

function load() {
  const ctx = vm.createContext({ Math, console, Object, Array, Number, isFinite, Float64Array });
  seedLog(ctx);
  ctx.window = ctx;
  for (const f of ["js/core/mat4.js", "js/physics/consts.js", "js/physics/tyre-model.js", "js/physics/ai-strategy.js", "js/physics/ai-start.js", "js/physics/ai-band.js", "js/physics/ai-drive.js"]) {
    vm.runInContext(readFileSync(join(ROOT, f), "utf8"), ctx, { filename: absSrc(f) });
  }
  return { A: vm.runInContext("AiDrive", ctx), PC: ctx.PhysicsConsts };
}

test("the AI's wing term is PhysicsConsts.DOWNFORCE, the player's number", () => {
  const { A, PC } = load();
  for (const v of [0, 20, 45, 64, 72]) {
    const q2 = Math.min(1, (v / PC.VMAX) ** 2);
    assert.ok(Math.abs(A.lateralScale(v, 0.5, 1, 1, PC.VMAX) - (1 + PC.DOWNFORCE * q2)) < 1e-12, `v ${v}`);
  }
});

test("the speed-keyed mu: LAT_MAX at rest, F1-like g in fast corners", () => {
  const { A, PC } = load();
  const g = (kph) => PC.LAT_MAX * A.lateralScale(kph / 3.6, 0.5, 1, 1, PC.VMAX) / 9.81;
  assert.equal(g(0), PC.LAT_MAX / 9.81);
  assert.ok(g(100) < 2.8, `slow corners stay mechanical: ${g(100).toFixed(2)} g at 100 km/h`);
  assert.ok(g(230) > 4.3 && g(230) < 5.2, `${g(230).toFixed(2)} g at 230 km/h (a 2025 car pulls ~4.5-5 g)`);
});

test("the rivals' planned corner grip: under the car's when slow, F1-like when fast (#16439)", () => {
  const { A, PC } = load();
  const g = (R) => { const v = A.rivalCornerSpeed(1 / R, PC.LAT_MAX, 1, PC.VMAX); return [v * 3.6, v * v / R / 9.81]; };
  for (const R of [12, 20, 28]) assert.ok(g(R)[1] < 0.8 * PC.LAT_MAX * A.lateralScale(g(R)[0] / 3.6, 0.5, 1, 1, PC.VMAX) / 9.81, `R ${R} m: ${g(R)[1].toFixed(2)} g`);
  for (let R = 40; R < 300; R++) { const [kph, a] = g(R); if (Math.abs(kph - 230) < 2) assert.ok(a > 4.3 && a < 5.2, `${a.toFixed(2)} g at ${kph.toFixed(0)} km/h`); }
});

test("the grip pair and REVISION move together: a new pair makes old lap records incomparable", () => {
  // SessionRecords.config, InputGhost and StrategyWire key on REVISION. Changing the pair? Bump REVISION, then this row.
  const { PC } = load();
  assert.deepEqual([PC.LAT_MAX, PC.DOWNFORCE, PC.REVISION], [18.25, 1.88, "2026-12-snow-grip-1"]);
});

const refs = loadRefs();
// Every ref in tests/data/corner-speed-refs.json, one headless lap per circuit (#14132).
// Lesmo 2 is excluded: its centreline is a geometry finding (#14130), not a grip one.
const GEOMETRY_OPEN = new Set(["monza/Lesmo 2"]);
let rowsP = null;
function allRows() {
  rowsP ??= (async () => {
    const out = [];
    for (const track of Object.keys(refs.circuits)) {
      const r = await measure({ track, refs, difficulty: "hard", laps: 1, seed: 1, pace: 1 });
      for (const x of r.refs) out.push({ ...x, key: `${track}/${x.name}` });
    }
    return out;
  })();
  return rowsP;
}
const median = (a) => { const s = a.slice().sort((x, y) => x - y), n = s.length; return n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2; };

test("every ref matches a game corner and sits within 0.7-1.45 of real (PACE 1, fastest AI)", async () => {
  const rows = await allRows();
  const want = Object.values(refs.circuits).reduce((n, c) => n + c.corners.length, 0);
  assert.equal(rows.length, want);
  for (const x of rows) {
    assert.ok(x.oursKph != null && Number.isFinite(x.ratio), `${x.key} matched a game corner`);
    if (GEOMETRY_OPEN.has(x.key)) continue;
    assert.ok(x.ratio >= 0.7 && x.ratio <= 1.45, `${x.key}: ours ${x.oursKph} km/h vs real ${x.realKph} (ratio ${x.ratio})`);
  }
});

test("the grip split is not inverted: median ratio 0.9-1.1 for slow (<= 91 km/h) and fast (>= 190 km/h) refs", async () => {
  const rows = (await allRows()).filter((x) => !GEOMETRY_OPEN.has(x.key));
  const slow = rows.filter((x) => x.realKph <= 91).map((x) => x.ratio);
  const fast = rows.filter((x) => x.realKph >= 190).map((x) => x.ratio);
  assert.ok(slow.length >= 5 && fast.length >= 4, `${slow.length} slow, ${fast.length} fast refs`);
  for (const [name, a] of [["slow", slow], ["fast", fast]]) {
    const m = median(a);
    assert.ok(m >= 0.9 && m <= 1.1, `${name} median ratio ${m.toFixed(3)} (${a.join(", ")})`);
  }
});

for (const [track, name] of [["suzuka", "Spoon"], ["silverstone", "Stowe"]]) {
  test(`${track} ${name}: the fastest AI's minimum speed is within ±10 % of OpenF1 (PACE 1)`, async () => {
    const row = (await allRows()).find((x) => x.key === `${track}/${name}`);
    assert.ok(row && row.oursKph != null, `${name} matched a game corner`);
    assert.ok(Math.abs(row.ratio - 1) <= 0.1, `${name}: ours ${row.oursKph} km/h vs real ${row.realKph} (ratio ${row.ratio})`);
  });
}

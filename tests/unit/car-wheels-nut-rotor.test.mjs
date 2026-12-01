// #7758: tape / blown-axle colours honour the tyre recipe's `nut`; a fractional
// rotor count rounds so the ring closes. Run: node --test tests/unit/car-wheels-nut-rotor.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadParts, buildTiers } from "../../tools/car/parts-sweep.mjs";

const M = loadParts();
const team = M.Teams.LIST[0];
const base = M.Parts.getVisualTiers({ ...M.Parts.DEFAULTS }, team);
const build = (wheels, tyres, brakes) =>
  buildTiers(M, team.id, { ...base, _visual: { ...base._visual, wheels, tyres, brakes } });
const near = (m, c) => {
  let n = 0;
  for (let i = 0; i < m.col.length; i += 3)
    if (Math.abs(m.col[i] - c[0]) < 1e-3 && Math.abs(m.col[i + 1] - c[1]) < 1e-3 && Math.abs(m.col[i + 2] - c[2]) < 1e-3) n++;
  return n;
};

test("tape wheel without nut takes the tyre recipe's nut colour", () => {
  const C = [0.11, 0.77, 0.33];
  const tape = near(build({ tape: 1 }, { nut: C }, {}), C);
  const plain = near(build({}, { nut: C }, {}), C);
  assert.ok(tape > plain, `tape verts in nut colour ${tape} must exceed no-tape ${plain}`);
});

test("fractional rotor counts round, so the stud ring is whole", () => {
  const tri = (r) => build({}, {}, { rotor: r }).idx.length / 3;
  assert.equal(tri(0.6), tri(1), "0.6 rounds to 1 → 3 studs, not 2");
  assert.equal(tri(1.4), tri(1), "1.4 rounds to 1 → 3 studs, not 5");
});

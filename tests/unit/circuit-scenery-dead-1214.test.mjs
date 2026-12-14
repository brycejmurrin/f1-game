// Circuit scenery dead code (#11806, hunt #11802): pins the cleanup so the
// dropped calls stay gone.
//   B1 Okayama — the full-lap gap-4 ARMCO covers every partial gap-4 run, so
//      the engine skipped them with a "re-laid" warning. They are deleted.
//   B2 Qatar — floodMastRing is always present, so the floodTower fallback
//      never ran. It is deleted.
//   B3 Zolder — three keep-outs were registered twice with identical args,
//      pushing duplicate segments into every barrierClear query.
// Vertex counts are unchanged (verify-track okayama/qatar/zolder); these tests
// pin the mechanism, not the geometry.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "path";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { buildContext } = require(path.join(ROOT, "tools/lib/track-build-vm.cjs"));

function build(id, wrap, keep) {
  const env = buildContext(keep ? { keep } : {});
  const def = env.Tracks.LIST.find((d) => d.id === id);
  assert.ok(def, `${id} def`);
  if (wrap) {
    const scenery = env.sandbox.TrackScenery[id];
    assert.equal(typeof scenery, "function", `${id} scenery loaded`);
    env.sandbox.TrackScenery[id] = (api) => scenery(wrap(api));
  }
  const track = env.Tracks.build(def, {});
  env.release(track);
}

test("okayama lays no guardrail the full-lap run already covers (B1)", () => {
  const lines = [];
  const keep = (...a) => lines.push(a.map(String).join(" "));
  build("okayama", null, keep);
  const relaid = lines.filter((l) => /re-laid/.test(l));
  assert.deepEqual(relaid, [], "no coincident guardrail run is skipped");
});

test("qatar carries no floodTower fallback (B2)", () => {
  const src = fs.readFileSync(path.join(ROOT, "js/circuits/scenery/qatar.js"), "utf8");
  assert.ok(!/\bfloodTower\b/.test(src), "floodTower helper is gone");
  assert.ok(!/typeof floodMastRing/.test(src), "floodMastRing is destructured, never guarded");
});

test("zolder registers each keep-out footprint once (B3)", () => {
  const calls = [];
  build("zolder", (api) => {
    const indexSolid = api.indexSolid;
    api.indexSolid = (...a) => { calls.push(a.map((v) => +(+v).toFixed(6)).join(",")); return indexSolid(...a); };
    return api;
  });
  assert.ok(calls.length > 0, "zolder registers keep-outs");
  const seen = new Set(), dups = [];
  for (const c of calls) { if (seen.has(c)) dups.push(c); seen.add(c); }
  assert.deepEqual(dups, [], "no keep-out registered twice with identical args");
});

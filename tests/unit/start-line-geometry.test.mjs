// The start gantry (gate) and the start-line decal (chequered line + pit lane + pit boxes + grid boxes),
// hashed on a real VM build. Pinned before buildGate / buildStartLine moved out of js/track/tracks.js into
// their own core module (#7927 m1d): a verbatim move keeps every byte, and track.startGate (the
// beam the start lamps hang from when no gantry is at the line, js/race/start-lights.js) with them.
//
// The hashes were recorded on the pre-move tree (tip 4802e27d). A change to the gate, the line, the pit
// lane / box / grid paint or a circuit's start geometry moves them on purpose: re-record with the reason.
// #9717 re-recorded the start-line decal column for the updated pit lane marks.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { buildContext } = require(path.join(ROOT, "tools", "lib", "track-build-vm.cjs"));

const typed = (k, v) => (ArrayBuffer.isView(v) ? Array.from(v) : v);
const hash = (o) => createHash("sha256").update(JSON.stringify(o, typed)).digest("hex").slice(0, 16);
const channels = (g) => ({ pos: g.pos, nrm: g.nrm, col: g.col, idx: g.idx });

// id → [gate geometry, start-line geometry, track.startGate]
const PINNED = {
  // #14130: monza re-recorded; the Lesmo 2 fillet shortens the lap 4.3 m and real elevation is read by arc
  // fraction, so the start gate/line heights shift (passes with the two monza files at base 0ee33507).
  monza: ["7c20b99b69362508", "f1391835a20ddf37", "e6392804871103b9"],
  monaco: ["361be326cd52b125", "013b8bbdceb648dc", "b34fecf57f1ce97a"],
  spa: ["bbd19d6377ebd19f", "726d310c924a9c34", "195ed20a40b8690d"],
};

test("the gate, the start-line decal and track.startGate build byte-identical on monza, monaco and spa", () => {
  const T = buildContext(null, { quiet: true });
  for (const [id, want] of Object.entries(PINNED)) {
    const made = [];
    // A recording backend: createMesh hands back its call index, so each mesh slot names its geometry.
    const gfx = { createMesh: (geo) => { made.push(geo); return { id: made.length - 1 }; } };
    const track = T.Tracks.build(T.Tracks.LIST.find((d) => d.id === id), { gfx });
    const got = [hash(channels(made[track.meshes.gate.id])), hash(channels(made[track.meshes.startline.id])), hash(track.startGate)];
    assert.deepEqual(got, want, `${id}: gate / start line / startGate geometry changed`);
  }
});

// The start gantry (gate) and the start-line decal (chequered line + pit lane + pit boxes + grid boxes),
// hashed on a real VM build. Pinned before buildGate / buildStartLine moved out of js/track/tracks.js into
// their own core module (#7927 m1d): a verbatim move keeps every byte, and track.startGate (the
// beam the start lamps hang from when no gantry is at the line, js/race/start-lights.js) with them.
//
// The hashes were recorded on the pre-move tree (tip 4802e27d). A change to the gate, the line, the pit
// lane / box / grid paint or a circuit's start geometry moves them on purpose: re-record with the reason.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const { buildContext } = require(path.join(ROOT, "tools", "lib", "track-build-vm.cjs"));

const typed = (k, v) => (ArrayBuffer.isView(v) ? Array.from(v) : v);
const hash = (o) => createHash("sha256").update(JSON.stringify(o, typed)).digest("hex").slice(0, 16);
const channels = (g) => ({ pos: g.pos, nrm: g.nrm, col: g.col, idx: g.idx });

// id → [gate geometry, start-line geometry, track.startGate]
const PINNED = {
  monza: ["f81bcb2af996ea0f", "f3eb14d7afeb5d0c", "7aafb6684de04f1b"],
  monaco: ["361be326cd52b125", "a636574cd2d32d3a", "b34fecf57f1ce97a"],
  spa: ["bbd19d6377ebd19f", "2aa390e0617f7f2b", "195ed20a40b8690d"],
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

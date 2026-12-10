// The circuit registry (Tracks.LIST / SEASON / seasonIndex / hydrate / circuitPayloadResident) on a VM build.
// Pinned before the block moved out of js/track/tracks.js (#7927 m1c): a verbatim move keeps the order, the
// season mapping, the identity hydrate preserves (SEASON and saved indexes hold LIST refs) and the TrackDefs
// in-place rewrite.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { buildContext } = require(path.join(ROOT, "tools", "lib", "track-build-vm.cjs"));
const hash = (o) => createHash("sha256").update(JSON.stringify(o)).digest("hex").slice(0, 16);

const T = buildContext({ quiet: true });
const { Tracks } = T;

test("LIST and SEASON keep their order, and seasonIndex maps each round onto LIST", () => {
  const ids = Tracks.LIST.map((d) => d.id);
  assert.equal(new Set(ids).size, ids.length, "LIST ids are unique");
  // LIST is window.TrackDefs mapped in order (one def per raw entry), so a circuit added later moves nothing here.
  assert.deepEqual(ids, (T.sandbox.window || T.sandbox).TrackDefs.map((d) => d.id));
  assert.ok(Tracks.SEASON.length > 0 && Tracks.SEASON.length < ids.length, "classics are filtered out of SEASON");
  assert.deepEqual(Tracks.SEASON.map((d) => d.id), Tracks.LIST.filter((d) => !d.classic).map((d) => d.id));
  Tracks.SEASON.forEach((d, r) => assert.equal(Tracks.LIST[Tracks.seasonIndex(r)], d, `round ${r}`));
  assert.equal(Tracks.seasonIndex(-1), -1);
  assert.equal(Tracks.seasonIndex(Tracks.SEASON.length), -1);
  assert.ok(Tracks.LIST.every((d) => Tracks.circuitPayloadResident(d)), "every VM circuit is full, not a meta stub");
  assert.equal(Tracks.circuitPayloadResident(null), false);
  assert.equal(Tracks.circuitPayloadResident({ path: { pts: [] } }), false);
});

// #10626 R1: the page and the agent call Tracks.circuitPayloadResident with no guard, so the VM load must export it.
test("Tracks exports circuitPayloadResident and fullRaw after the tracks VM load", () => {
  assert.equal(typeof Tracks.circuitPayloadResident, "function");
  assert.equal(typeof Tracks.fullRaw, "function");
});

// #10626 R2: one lookup for ensureCircuit (page) and circuitOnce (worker): the LAST push with a path wins.
test("fullRaw skips a meta stub and returns the full push for the same id", () => {
  const stub = { id: "monza", _metaOnly: true };
  const full = { id: "monza", path: { pts: [[0, 0, 0]] } };
  const other = { id: "spa", path: { pts: [[1, 0, 0]] } };
  assert.equal(Tracks.fullRaw("monza", [stub, full, other]), full);
  assert.equal(Tracks.fullRaw("monza", [full, stub]), full, "a stub pushed after the full def does not hide it");
  assert.equal(Tracks.fullRaw("monza", [stub, { id: "monza", path: { pts: [] } }]), null, "an empty path is not full");
  assert.equal(Tracks.fullRaw("monza", null), null);
  assert.equal(Tracks.fullRaw("nope", [stub, full]), null);
});

test("hydrate refuses junk, is a no-op on a resident def, and fills a meta stub in place", () => {
  assert.equal(Tracks.hydrate(null), false);
  assert.equal(Tracks.hydrate({}), false);
  assert.equal(Tracks.hydrate({ id: "no-such-circuit" }), false);

  const id = "monza";
  const idx = Tracks.LIST.findIndex((d) => d.id === id);
  const cur = Tracks.LIST[idx];
  const TD = (T.sandbox.window || T.sandbox).TrackDefs;
  const raw = TD.find((d) => d.id === id);
  assert.ok(raw, "the VM holds the raw def in window.TrackDefs");
  assert.equal(Tracks.hydrate(raw), true, "a resident def reports true");
  assert.equal(Tracks.LIST[idx], cur, "LIST holds the same object");

  // A title-meta stub: the same object loses its payload and gains _metaOnly, as circuit-meta.js leaves it.
  const keep = Object.keys(cur).sort();
  const want = hash(keep.map((k) => (k === "points" ? cur.points.length : typeof cur[k])));
  cur._metaOnly = true;
  assert.equal(Tracks.circuitPayloadResident(cur), false);
  assert.equal(Tracks.hydrate(raw), true);
  assert.equal(Tracks.LIST[idx], cur, "hydrate fills the stub in place (SEASON / saved indexes hold it)");
  assert.equal(cur._metaOnly, undefined);
  assert.equal(Tracks.circuitPayloadResident(cur), true);
  assert.equal(Object.getOwnPropertyDescriptor(cur, "points").get, undefined, "points become a plain value");
  assert.equal(TD.find((d) => d.id === id), raw, "TrackDefs keeps the same raw object (foundation holds find() refs)");
  assert.equal(raw._metaOnly, undefined);
  assert.equal(hash(Object.keys(cur).sort().map((k) => (k === "points" ? cur.points.length : typeof cur[k]))), want);
});

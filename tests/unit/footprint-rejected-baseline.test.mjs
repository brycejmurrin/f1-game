// Shrink-only ratchet: a modelGroup whose footprint the road guard rejects on
// every build ("footprint rejected" in verify-track's diagnostics, pit-complex
// supersessions excluded) must be in tests/data/footprint-rejected-baseline.json,
// and a row that lands now must be removed. tools/track/footprint-rejected.cjs
// is the CLI (`--all --update` drops stale rows and never adds one). The fleet
// test is narrowed by APEX_CIRCUITS like every sweep (tools/lib/circuit-scope.cjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { assertNoStale } from "../../tools/lib/stale-rows.mjs";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const FR = require("../../tools/track/footprint-rejected.cjs");
const MANIFEST = require("../../tools/manifest.cjs");
const { scope } = require("../../tools/lib/circuit-scope.cjs");

test("rejectedIds keeps only non-pit footprint rejections, once each", () => {
  const track = { modelDiagnostics: { suppressed: [
    { id: "b", reason: "footprint rejected" },
    { id: "a", reason: "emitted footprint rejected" },
    { id: "b", reason: "footprint rejected" },
    { id: "pit-garages-10", reason: "superseded by the pit complex" },
    { id: "pit-x", reason: "emitted footprint superseded by the pit complex" },
  ] } };
  assert.deepEqual(FR.rejectedIds(track), ["a", "b"]);
  assert.deepEqual(FR.rejectedIds({}), []);
});

test("compare flags a new id and a stale row; shrink only removes", () => {
  const baseline = { _why: "x", c1: ["old", "kept"], c2: ["gone"] };
  const measured = { c1: ["kept", "new"] };
  const { added, stale } = FR.compare(measured, baseline, ["c1", "c2"]);
  assert.deepEqual(added, ["c1: new"]);
  assert.deepEqual(stale.sort(), ["c1: old", "c2: gone"]);
  const next = FR.shrink(measured, baseline, ["c1", "c2"]);
  assert.deepEqual(next, { _why: "x", c1: ["kept"] }, "never adds 'new', drops emptied circuits");
});

test("baseline names only real circuits and lists each id once", () => {
  const base = FR.readBaseline();
  const roster = new Set(MANIFEST.CIRCUITS);
  for (const [k, ids] of Object.entries(base)) {
    if (k === "_why") continue;
    assert.ok(roster.has(k), `${k} is a circuit`);
    assert.ok(Array.isArray(ids) && ids.length > 0, `${k}: non-empty list`);
    assert.equal(new Set(ids).size, ids.length, `${k}: no duplicates`);
  }
});

// One build per scoped circuit, shared by the two fleet tests below: each keeps only its modelDiagnostics.
let fleet = null;
function buildFleet() {
  if (fleet) return fleet;
  const { buildContext } = require("../../tools/track/verify-track.cjs");
  const Tracks = buildContext(null, { quiet: true });
  fleet = new Map();
  for (const id of scope(MANIFEST.CIRCUITS)) {
    const def = Tracks.LIST.find((d) => d.id === id);
    assert.ok(def, `no such track: ${id}`);
    fleet.set(id, Tracks.build(def, {}).modelDiagnostics);
  }
  return fleet;
}

test("no new never-landing modelGroup, and no stale baseline row (fleet)", { timeout: 900000 }, () => {
  const built = buildFleet(), ids = [...built.keys()];
  assert.ok(ids.length > 0, "measured at least one circuit");
  const measured = {};
  for (const id of ids) {
    const r = FR.rejectedIds({ modelDiagnostics: built.get(id) });
    if (r.length) measured[id] = r;
  }
  const { added, stale } = FR.compare(measured, FR.readBaseline(), ids);
  assert.deepEqual(added, [], "a new 'footprint rejected' modelGroup: move it clear of the road");
  assertNoStale(stale, "a baseline row lands now: node tools/track/footprint-rejected.cjs --all --update");
});

// Registered hero landmarks (tests/data/landmarks/<circuit>.json) SHIP: each id is emitted, as a required
// modelGroup, in the built scenery. A required group is not a guarantee by itself: one whose footprint lands
// in the pit complex is downgraded and dropped (js/track/scenery/models.js), and one behind an outer
// `if (!onTrack(...))` is never called, and neither fails verify-track. Audit js-circuits-02 F1.
// KNOWN_UNSHIPPED is the explicit list of registered ids that do not ship, each with how it is lost.
// What is left is the six circuit pit buildings: the engine's generic garage row stands on the same
// ground, so each waits for a circuit-owned pit building to replace that row. A new id cannot join
// silently, and an entry that starts shipping fails until it is removed here.
const KNOWN_UNSHIPPED = {
  superseded: [   // footprint inside the engine pit complex: suppressed "superseded by the pit complex"
    "dijon-pit-garages", "estoril-pit-terrace", "korea-pit-complex", "mosport-pit-garages",
    "okayama-pit-garages", "portimao-pit-blocks",
  ],
  neverCalled: [],  // skipped by the circuit's own outer onTrack() guard: no diagnostic at all
};

test("registered hero landmarks are emitted as required model groups (fleet)", { timeout: 900000 }, () => {
  const dir = path.resolve(ROOT, "tests/data/landmarks");
  const registered = new Map();   // landmark id -> circuit
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".json")))
    for (const id of JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")).ids) registered.set(id, f.slice(0, -5));
  const known = new Map();
  for (const [how, ids] of Object.entries(KNOWN_UNSHIPPED)) for (const id of ids) known.set(id, how);
  assert.deepEqual([...known.keys()].filter((id) => !registered.has(id)), [], "KNOWN_UNSHIPPED names only registered ids");
  const built = buildFleet(), missing = [], stale = [];
  let checked = 0;
  for (const [id, circuit] of registered) {
    if (!built.has(circuit)) continue;   // APEX_CIRCUITS narrowed it out
    checked++;
    const d = built.get(circuit), shipped = Array.from(d.emitted || []).some((e) => e.id === id && e.required);
    const sup = Array.from(d.suppressed || []).find((e) => e.id === id), inv = Array.from(d.invalid || []).find((e) => e.id === id);
    const how = shipped ? "shipped" : sup && /superseded by the pit complex/.test(sup.reason) ? "superseded"
      : !sup && !inv && !Array.from(d.emitted || []).some((e) => e.id === id) ? "neverCalled"
      : `lost (${sup ? sup.reason : inv ? inv.reason : "emitted, not required"})`;
    if (known.has(id)) { if (how !== known.get(id)) stale.push(`${circuit}: ${id} is ${how}, listed ${known.get(id)}`); }
    else if (how !== "shipped") missing.push(`${circuit}: ${id} ${how}`);
  }
  assert.ok(checked > 0, "checked at least one registered landmark");
  assert.deepEqual(missing, [], "a registered landmark does not ship");
  assert.deepEqual(stale, [], "a KNOWN_UNSHIPPED row changed: update or remove it");
});

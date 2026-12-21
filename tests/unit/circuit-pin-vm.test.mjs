/* circuit-pin-vm.test.mjs — the frozen Monza fixture and createGame({ pinCircuits }) (#14199, plan #14196).
 *
 * VM suites that place scenarios by lap fraction break whenever live Monza's geometry moves
 * (#14179). tools/lib/game-vm.cjs can swap the two live circuit files for a frozen pair named
 * in tests/data/circuit-pins.json. This file proves: the fixture bytes match their pinned
 * sha256 (never hand-edited), a pinned boot reads the fixtures and not the live files, a
 * default boot stays live, and on the tip that copied it the pinned track equals the live one.
 *
 * Run: node --test tests/unit/circuit-pin-vm.test.mjs   (~8 s, two boots)
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ROOT, read } from "../helpers/root.mjs";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");
const PINS = JSON.parse(read("tests/data/circuit-pins.json"));
const LIVE = ["js/circuits/monza.js", "js/circuits/scenery/monza.js"];
const FROZEN = LIVE.map((f) => PINS.monza.files[f]);

let pinned, live;
before(async () => {
  pinned = await createGame({ track: "monza", pinCircuits: ["monza"] });
  live = await createGame({ track: "monza", pinCircuits: [] });
});
after(() => { if (pinned) pinned.close(); if (live) live.close(); });

const loaded = (g) => g.record.scripts.filter((s) => !s.error).map((s) => s.file);
const sum = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };

test("each fixture file matches its pinned sha256 (a fixture is never hand-edited)", () => {
  assert.equal(Object.keys(PINS.monza.sha256).length, FROZEN.length);
  for (const f of FROZEN) {
    assert.ok(f, "circuit-pins.json maps every live Monza file");
    const got = createHash("sha256").update(fs.readFileSync(path.join(ROOT, f))).digest("hex");
    assert.equal(got, PINS.monza.sha256[f], `${f} changed after it was pinned; re-pin with a fresh copy`);
    assert.match(fs.readFileSync(path.join(ROOT, f), "utf8").split("\n", 1)[0], new RegExp(PINS.monza.sha),
      `${f} header names its source sha`);
  }
});

test("a pinned boot loads the fixture pair and never the live files", () => {
  const files = loaded(pinned);
  for (const f of FROZEN) assert.ok(files.includes(f), `pinned boot did not load ${f}`);
  for (const f of LIVE) assert.ok(!files.includes(f), `pinned boot still loaded live ${f}`);
  assert.deepEqual(pinned.record.scripts.filter((s) => s.error), []);
});

test("a default boot stays on the live circuit files", () => {
  const files = loaded(live);
  for (const f of LIVE) assert.ok(files.includes(f), `live boot did not load ${f}`);
  for (const f of FROZEN) assert.ok(!files.includes(f), `live boot loaded fixture ${f}`);
});

test("an unknown pin id fails loudly", async () => {
  await assert.rejects(() => createGame({ pinCircuits: ["nowhere"] }), /no circuit pin for "nowhere"/);
});

// circuit-pins.json `built` is what the fixture built on the tip that copied it. The pinned boot
// must always reproduce it; the live boot must too while live Monza is still byte-identical to the
// copy (once #14179 moves live Monza, only the pinned half applies — that is the fixture's job).
const fingerprint = (T) => ({ n: T.n, total: T.total, toTurnInSum: sum(T.toTurnIn) });
const sameTrack = (got, want, who) => {
  assert.equal(got.n, want.n, `${who}: node count`);
  assert.ok(Math.abs(got.total - want.total) < 1e-6, `${who}: lap length ${got.total} vs ${want.total}`);
  assert.ok(Math.abs(got.toTurnInSum - want.toTurnInSum) < 1e-6, `${who}: toTurnIn sum ${got.toTurnInSum} vs ${want.toTurnInSum}`);
};
const liveUnchanged = () => LIVE.every((f) => {
  const frozen = read(PINS.monza.files[f]);
  return frozen.slice(frozen.indexOf("\n") + 1) === read(f);
});

test("the pinned boot builds the track the fixture built when it was copied", () => {
  const P = pinned.G.track;
  assert.equal(P.def.id, "monza");
  assert.ok(P.n > 0 && P.toTurnIn && P.toTurnIn.length > 0, "the pinned track built its centreline and line");
  sameTrack(fingerprint(P), PINS.monza.built, "pinned");
});

test("while live Monza equals the copy, the live boot builds the same track", () => {
  // After live Monza moves, the pinned test above carries the guarantee; this one has nothing to compare.
  if (liveUnchanged()) sameTrack(fingerprint(live.G.track), PINS.monza.built, "live");
});

// The drill suites (#14200) boot through tests/helpers/drill-boot.mjs: bootDrill, bootLazy and drillDrive all reach
// createGame via drillGame, which pins Monza unless the caller says `live: true` or names its own pinCircuits.
test("drill helpers boot the frozen Monza by default; live: true and explicit pins opt out", async () => {
  const { drillGameOpts, bootLazy, DRILL_PINS } = await import("../helpers/drill-boot.mjs");
  assert.deepEqual([...DRILL_PINS], ["monza"]);
  assert.deepEqual(drillGameOpts({ carMeshes: false }), { carMeshes: false, pinCircuits: ["monza"] });
  assert.deepEqual(drillGameOpts(), { pinCircuits: ["monza"] });
  assert.deepEqual(drillGameOpts({ live: true }), { pinCircuits: [] }, "live: true must beat an APEX_PIN_CIRCUITS env");
  assert.deepEqual(drillGameOpts({ live: true, pinCircuits: ["monza"] }), { pinCircuits: ["monza"] });
  for (const h of ["drill-drive-vm.mjs", "charge-drill-vm.mjs", "lines-drill-vm.mjs", "tyre-heat-drill-vm.mjs"]) {
    const src = read("tests/helpers/" + h);
    assert.doesNotMatch(src, /game-vm\.cjs/, `${h} reaches createGame directly; boot through drill-boot.mjs`);
    assert.match(src, /from "\.\/drill-boot\.mjs"/, `${h} does not boot through drill-boot.mjs`);
  }
  const g = await bootLazy({ carMeshes: false, track: "monza" }, []);   // circuits hydrate when picked
  try {
    const files = loaded(g);
    for (const f of FROZEN) assert.ok(files.includes(f), `a drill boot did not load ${f}`);
    for (const f of LIVE) assert.ok(!files.includes(f), `a drill boot still loaded live ${f}`);
  } finally { g.close(); }
});

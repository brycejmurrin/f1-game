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
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PINS = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/data/circuit-pins.json"), "utf8"));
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

test("the copy is faithful at birth: pinned and live Monza build the same track", (t) => {
  const P = pinned.G.track, L = live.G.track;
  assert.equal(P.def.id, "monza");
  const liveSame = LIVE.every((f) => {
    const frozen = fs.readFileSync(path.join(ROOT, PINS.monza.files[f]), "utf8");
    return frozen.slice(frozen.indexOf("\n") + 1) === fs.readFileSync(path.join(ROOT, f), "utf8");
  });
  if (!liveSame) { t.skip("live Monza has moved since the pin — the fixture is doing its job"); return; }
  assert.ok(P.n > 0 && P.toTurnIn && P.toTurnIn.length > 0, "the pinned track built its centreline and line");
  assert.equal(P.n, L.n, "node count");
  assert.equal(P.total, L.total, "lap length");
  assert.equal(sum(P.toTurnIn), sum(L.toTurnIn), "toTurnIn sum");
});

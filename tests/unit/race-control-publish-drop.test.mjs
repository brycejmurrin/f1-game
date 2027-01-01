/* race-control-publish-drop.test.mjs — two host publishes race control owed (#11612).
 *
 * m1: setEnabled(false) with a caution flying reset the machine to GREEN but
 *     published nothing, so a networked guest kept the dropped flag.
 * m2: debris going inactive mid-flag froze the LEVEL (right) and the hazard
 *     counts with it (wrong): total/sectors ride the payload.
 * #16274: a guest's own CAUTIONS switch must not drop the host's flag.
 *
 * Run: node --test tests/unit/race-control-publish-drop.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { seedLog } from "../helpers/seed-log.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";
import { ROOT } from "../helpers/root.mjs";

function load(debris) {
  const ctx = withM4(vm.createContext({
    Math, JSON, Object, Array, String, Number, isNaN, isFinite, console, DebrisWorld: debris,
  }));
  seedLog(ctx);
  vm.runInContext(readFileSync(join(ROOT, "js/race/race-control.js"), "utf8"), ctx,
    { filename: absSrc("js/race/race-control.js") });
  return vm.runInContext("RaceControl", ctx);
}

const hazards = (total, worst) =>
  ({ total, redTotal: total, sectors: [0, worst, 0], worst: { count: worst, sector: 1, frac: 0.4 } });

/** A networked host that owns race control; every publish lands in `sent`. */
function hostCtx(sent) {
  const saved = new Map([["caution", true]]);
  return {
    state: "race", ranked: [],
    netPlay: { active: () => true, ownsRaceControl: () => true, reportCaution: (d) => sent.push(d) },
    store: { get: (k, d) => (saved.has(k) ? saved.get(k) : d), set: (k, v) => saved.set(k, v) },
  };
}

const run = (rc, secs) => { for (let t = 0; t < secs * 60; t++) rc.update(1 / 60); };

test("setEnabled(false) under a flying caution publishes one GREEN", () => {
  const sent = [];
  const rc = load({ active: () => true, hazards: () => hazards(10, 2) }).create(hostCtx(sent));
  run(rc, 1);
  assert.ok(rc.info().level > 0, "a caution flies before the switch");
  const before = sent.length;
  rc.setEnabled(false);
  const after = sent.slice(before);
  assert.equal(after.length, 1, `expected one publish, got ${after.length}`);
  assert.equal(after[0].level, 0, "the published level is GREEN");
  run(rc, 1);
  assert.equal(sent.length, before + 1, "no further publish while CAUTIONS stays off");
});

test("a guest turning CAUTIONS off keeps showing the host's safety car (#16274)", () => {
  const sent = [], net = { on: true };
  const RC = load({ active: () => true, hazards: () => hazards(10, 2) });
  const host = RC.create(hostCtx(sent));
  run(host, 1);
  assert.equal(host.info().level, 3, "precondition: the host's safety car is out");
  const ctx = hostCtx([]);
  ctx.netPlay = { active: () => net.on, ownsRaceControl: () => !net.on, reportCaution() {} };
  const guest = RC.create(ctx);
  assert.equal(guest.apply(sent.at(-1)), true);
  const before = sent.length;
  assert.equal(guest.setEnabled(false), false, "the setting itself still goes off");
  run(guest, 1);
  assert.equal(guest.info().level, 3, "the host's flag stays up, with no new message from it");
  assert.equal(sent.length, before, "and the host sent nothing to restore it");
  guest.apply({ ...sent.at(-1), level: 0, total: 0, sectors: [0, 0, 0] });
  assert.equal(guest.info().level, 0, "the host's green still clears it");
  // Race control comes to this peer (the host dropped): CAUTIONS off now drops a flag again.
  guest.setEnabled(true); guest.apply(sent.at(-1)); net.on = false;
  guest.setEnabled(false);
  assert.equal(guest.info().level, 0, "off the network its own switch decides");
});

test("debris going inactive mid-flag publishes total 0 and keeps the frozen level", () => {
  const sent = [];
  let active = true;
  const rc = load({ active: () => active, hazards: () => hazards(10, 2) }).create(hostCtx(sent));
  run(rc, 1);
  const level = rc.info().level;
  assert.equal(level, 3, "safety car flies");
  assert.equal(sent.at(-1).total, 10, "the flying flag carried the hazard count");
  const before = sent.length;
  active = false;
  run(rc, 2);
  const next = sent[before];
  assert.ok(next, "a payload left the host after debris went inactive");
  assert.equal(next.total, 0, "the stale hazard total is cleared");
  assert.deepEqual([...next.sectors], [0, 0, 0], "the stale sector counts are cleared");
  assert.equal(next.level, level, "the LEVEL stays frozen");
  assert.equal(rc.info().level, level, "the flag is still up");
  assert.equal(sent.length, before + 1, "one publish, not one per frame");
});

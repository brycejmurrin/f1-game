// #7932 PR A: the shared helpers the data tabs now call (DataTabUtils.saveBlob, driver helpers, offsetHours).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { seedDom } from "../helpers/seed-dom.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

function host(extra = {}) {
  const clicks = [], revoked = [], timers = [];
  const a = { click() { clicks.push(this.download); }, remove() {} };
  const ctx = vm.createContext({
    document: { createElement: () => a, body: { appendChild() {} } },
    URL: { createObjectURL: () => "blob:x", revokeObjectURL: (u) => revoked.push(u) },
    setTimeout: (fn, ms) => { timers.push(ms); fn(); },
    window: { devicePixelRatio: 2 }, ...extra,
  });
  seedDom(ctx);
  for (const f of ["js/data/tab-utils.js", "js/data/real-race-script.js"]) {
    try { vm.runInContext(readFileSync(f, "utf8").replace(/^const\b/m, "var"), ctx, { filename: absSrc(f) }); } catch (e) { if (f.endsWith("tab-utils.js")) throw e; }
  }
  return { ctx, clicks, revoked, timers };
}

test("DataTabUtils.saveBlob: anchor click and one revoke without NativeDownload", async () => {
  const h = host();
  await vm.runInContext("DataTabUtils", h.ctx).saveBlob({}, "f.json");
  assert.deepEqual(h.clicks, ["f.json"]); assert.deepEqual(h.revoked, ["blob:x"]); assert.deepEqual(h.timers, [4000]);
});

test("DataTabUtils.saveBlob: native path saves once and clicks nothing", async () => {
  const saved = [];
  const h = host({ NativeDownload: { viable: () => true, saveBlob: async (b, n) => { saved.push(n); } } });
  await vm.runInContext("DataTabUtils", h.ctx).saveBlob({}, "g.ics");
  assert.deepEqual(saved, ["g.ics"]); assert.equal(h.clicks.length, 0); assert.equal(h.revoked.length, 0);
});

test("DataTabUtils.driverLabel / driverIndex / canvasRatio / staleTracker", () => {
  const U = vm.runInContext("DataTabUtils", host().ctx);
  assert.equal(U.driverLabel({ code: "VER" }, 1), "VER");
  assert.equal(U.driverLabel({}, 44), "#44");
  assert.equal(U.driverLabel(undefined, 44), "#44");
  assert.equal(U.driverLabel({}, null), "—");
  assert.equal(U.driverLabel({}, undefined), "—");
  assert.deepEqual(Object.keys(U.driverIndex([{ num: 1 }, { num: null }, null, { num: 4 }])), ["1", "4"]);
  assert.equal(U.canvasRatio(1, 2), 2);          // dpr 2, cap 2
  assert.equal(U.canvasRatio(2, 3, 1), 3);       // capped at 3
  assert.equal(U.canvasRatio(0.1, 3, 1), 1);        // floor 1
  assert.equal(U.staleTracker().since(), null);   // no F1API: tracks nothing
});

test("offsetHours: signed, half-hour offsets and a missing value", () => {
  const S = vm.runInContext("DataRealRaceScript", host().ctx);
  assert.equal(S.offsetHours("-03:30:00"), -3.5);
  assert.equal(S.offsetHours("+05:30:00"), 5.5);
  assert.equal(S.offsetHours("05:30:00"), 5.5);
  assert.equal(S.offsetHours(undefined), 0);
});

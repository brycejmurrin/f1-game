// menu-sheet-gate-marks.test.mjs — MenuSheetGate.idle writes a User Timing mark
// once per deferral, not once per 32 ms slice while Settings stays open
// (#7490 row 36: ~31 marks/s on base). Drives js/core/menu-sheet-gate.js in a VM
// with a fake clock: 1 s of the sheet open, 1 s closed-but-inputting, 1 s open.
// Run: node --test tests/unit/menu-sheet-gate-marks.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";
const FILE = "js/core/menu-sheet-gate.js";

function makeGate() {
  let now = 0;
  const marks = [];
  const sheet = { hidden: false }, garage = { hidden: true };
  const dom = { getElementById: (id) => (id === "pmsettings" ? sheet : id === "carsetup" ? garage : null) };
  const ctx = vm.createContext({
    performance: { now: () => now, mark: (n) => marks.push({ n, at: now }) },
    // Fake timers: advance the clock, resolve on the next microtask.
    setTimeout: (fn, ms) => { now += ms || 0; Promise.resolve().then(fn); return 1; },
    document: dom,
    Object, Promise, WeakMap,
  });
  vm.runInContext(fs.readFileSync(path.join(ROOT, FILE), "utf8"), ctx, { filename: absSrc(FILE) });
  return { Gate: vm.runInContext("MenuSheetGate", ctx), marks, sheet, garage, clock: () => now };
}

test("idle marks deferral once per open, not every slice, over 1 s with Settings open", async () => {
  const { Gate, marks, sheet, clock } = makeGate();
  const slice = () => Gate.slice(32); // the production 32 ms yield
  // Sheet open for 1 s of fake time, then it closes and the quiet clock elapses.
  let lastInput = 0;
  const current = () => {
    if (clock() >= 1000 && !sheet.hidden) { sheet.hidden = true; lastInput = clock(); }
    return true;
  };
  assert.equal(await Gate.idle(current, 500, () => lastInput, slice), true);
  assert.ok(clock() >= 1500, `idle resolved after the sheet closed and ${clock()} ms passed`);
  const deferred = marks.filter((m) => m.n === "apex:menu-prep:deferred");
  assert.equal(deferred.length, 1, `one deferred mark for one open (got ${deferred.length} in ${clock()} ms)`);
  assert.equal(deferred[0].at, 0, "marked on the open transition");
});

test("idle marks again when the sheet re-opens after closing", async () => {
  const { Gate, marks, sheet, clock } = makeGate();
  // open 0–1000, closed 1000–1200 (input keeps the quiet clock running), open 1200–2200, then closed.
  const phase = () => { const t = clock(); return t < 1000 || (t >= 1200 && t < 2200); };
  const current = () => { sheet.hidden = !phase(); return true; };
  const lastInput = () => (clock() < 2200 ? clock() : 2200); // input until 2.2 s, then quiet
  assert.equal(await Gate.idle(current, 300, lastInput, () => Gate.slice(32)), true);
  const deferred = marks.filter((m) => m.n === "apex:menu-prep:deferred");
  assert.equal(deferred.length, 2, `one mark per open (got ${deferred.length}: ${deferred.map((m) => m.at)})`);
});

// garage-first-frame flake (trains #8238, #8240): the title build finished after the GARAGE tap and
// menuFinish's warmPrograms() started a TLX program warm with the garage up; render() veils an open
// garage while warming, so the bay that had drawn went black. The idle gate must hold while #carsetup is up.
test("idle holds while the garage is open, with no input, and resolves idleMs after it closes", async () => {
  const { Gate, sheet, garage, clock } = makeGate();
  sheet.hidden = true; garage.hidden = false;
  let closedAt = -1;
  const current = () => {
    if (clock() >= 2000 && !garage.hidden) { garage.hidden = true; closedAt = clock(); }
    return true;
  };
  // The DONE tap that closes the garage is the last input.
  assert.equal(await Gate.idle(current, 500, () => Math.max(0, closedAt), () => Gate.slice(32)), true);
  assert.ok(closedAt >= 2000, "the garage closed before idle resolved");
  assert.ok(clock() >= closedAt + 500, `resolved ${clock()} ms, the idle window after the close at ${closedAt}`);
  assert.equal(Gate.open(), false, "open() stays Settings-only (watch() parks on #pmsettings)");
});

test("garageOpen reads #carsetup only", () => {
  const { Gate, garage } = makeGate();
  assert.equal(Gate.garageOpen(), false);
  garage.hidden = false;
  assert.equal(Gate.garageOpen(), true);
});

test("#16044 V2: a garage covered by Photo Studio still reads open until the cover is lifted", () => {
  const { Gate, garage } = makeGate();
  let cover = true;
  garage.hasAttribute = (name) => name === "data-photo-cover" && cover;
  assert.equal(Gate.garageOpen(), true, "hidden, but the livery draft is live");
  cover = false;
  assert.equal(Gate.garageOpen(), false);
});

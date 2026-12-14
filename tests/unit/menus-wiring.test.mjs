/* menus-wiring.test.mjs — #11881: the quali.* wrappers wait on the quali bundle (B1),
 * and one apexcontrollerprofilechange renders the controller profile once (B2).
 * Run: node --test tests/unit/menus-wiring.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { makeDom } from "../helpers/mini-dom.mjs";
import { gameSource, GAME_REL } from "../helpers/game-source.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

// GameResultsSheet is resident, QualiSheet 404s: before the fix ensureSheet
// resolved true at once and the call was silently dropped.
function boot(loadQuali) {
  const warns = [], calls = [];
  let loads = 0;
  const ctx = vm.createContext({
    Log: { info() {}, warn: (_s, m) => warns.push(m) },
    ApexRoster: { LAZY_RESULTS_SHEET: ["js/ui/results-sheet.js", "js/ui/quali-sheet.js"], LAZY_RESULTS_SHEET_EDGES: [] },
    ScriptLoader: { create: () => ({ load: () => { loads++; if (loadQuali) ctx.QualiSheet = { create: () => ({ open: (r) => calls.push(["open", r]) }) }; return Promise.resolve(loadQuali); } }) },
    GameResultsSheet: { create: () => ({}), row() {} },
    Promise,
  });
  vm.runInContext(read("js/ui/results-boot.js").replace(/^const\b/gm, "var"), ctx, { filename: absSrc("js/ui/results-boot.js") });
  return { q: ctx.GameResults.create({}).quali, warns, calls, loads: () => loads };
}

test("quali.* waits on ensureQuali, not the resident results sheet (B1)", async () => {
  const ok = boot(true);
  ok.q.open(["row"]);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(ok.loads(), 1, "the quali bundle is fetched although GameResultsSheet is resident");
  assert.deepEqual(ok.calls, [["open", ["row"]]], "the cold call replays on QualiSheet");

  const bad = boot(false);
  bad.q.open(["row"]);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(bad.calls, []);
  assert.ok(bad.warns.some((m) => /open dropped/.test(m)), "a failed quali load is logged, not dropped silently: " + bad.warns.join(" | "));
});

test("one apexcontrollerprofilechange renders the controller profile once (B2)", async () => {
  const dom = makeDom({ readyState: "loading" }), events = new Map();
  const on = (t, fn) => { const l = events.get(t) || []; l.push(fn); events.set(t, l); };
  const sb = { document: dom.document, setTimeout, addEventListener: on, removeEventListener() {} };
  sb.window = sb; vm.createContext(sb);
  vm.runInContext(read("js/ui/controller-profile-controls.js"), sb, { filename: absSrc("js/ui/controller-profile-controls.js") });
  let renders = 0, keyRenders = 0;
  const input = { controllerProfile: () => { renders++; return { label: "Pad", saved: true }; }, resetControllerProfile() {} };
  sb.controllerProfileUi = vm.runInContext("ControllerProfileControls", sb).create({ host: dom.body, input });
  sb.keyBinds = { render: () => { keyRenders++; } };
  // game.js's own listener for the event, run as shipped.
  const line = gameSource().split("\n").find((l) => l.includes('addEventListener("apexcontrollerprofilechange"'));
  assert.ok(line, "game.js still listens for the event (KeyBinds re-render)");
  vm.runInContext(line, sb, { filename: absSrc(GAME_REL) });
  renders = 0;
  for (const fn of events.get("apexcontrollerprofilechange")) fn();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(renders, 1, "one event, one controller-profile render");
  assert.equal(keyRenders, 1, "KeyBinds still re-renders on the event");
});

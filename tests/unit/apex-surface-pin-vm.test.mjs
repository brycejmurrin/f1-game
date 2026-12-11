/* apex-surface-pin-vm.test.mjs — pins the __apex method set before the apex.js carves.
 * @doc Boots the game VM and compares Object.keys(__apex), sorted, with tests/data/apex-surface.json; every agentHelp() manifest entry must name a real hook (#6635 item 0).
 * A carve that silently drops (or adds) a hook fails here. An intentional change
 * edits tests/data/apex-surface.json in the same PR. ~3 s (one VM boot).
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createGame } = require("../../tools/lib/game-vm.cjs");
const PIN = new URL("../data/apex-surface.json", import.meta.url);
const PINNED = JSON.parse(fs.readFileSync(PIN, "utf8"));
const pinned = PINNED.keys;

let g = null;
before(async () => { g = await createGame({ storage: { trackId: "monza" } }); });
after(() => { if (g) g.close(); });

test("the pinned list is sorted and has no duplicates", () => {
  assert.deepEqual(pinned, [...new Set(pinned)].sort());
});

test("Object.keys(__apex) matches tests/data/apex-surface.json", () => {
  const live = Object.keys(g.apex).sort();
  const have = new Set(live), want = new Set(pinned);
  const added = live.filter(k => !want.has(k));
  const dropped = pinned.filter(k => !have.has(k));
  assert.deepEqual({ added, dropped }, { added: [], dropped: [] },
    "__apex surface changed: edit tests/data/apex-surface.json in the same PR if it is intended");
});

test("every __apex member is a function, except the pinned namespaces", () => {
  const notFn = Object.keys(g.apex).filter(k => typeof g.apex[k] !== "function").sort();
  assert.deepEqual(notFn, PINNED.namespaces);
});

test("every agentHelp() manifest entry names a pinned hook", () => {
  const h = g.apex.agentHelp();
  const want = new Set(pinned);
  const entries = ["perceive", "know", "act", "detail"].flatMap(sec => Object.keys(h[sec] || {}));
  assert.ok(entries.length > 10, "manifest sections missing");
  const ghosts = entries.map(e => e.split("(")[0]).filter(n => !want.has(n));
  assert.deepEqual(ghosts, [], "agentHelp() lists a hook __apex does not have");
});

// #10820: a race-state mutator refuses during a live multiplayer race (outside test mode) and works offline;
// readers stay open, and an arg-gated hook still reads with no argument.
test("race-state mutators refuse under live netPlay and work offline", () => {
  const np = g.G.netPlay, wasActive = np.active, wasTest = g.sandbox.__TEST_MODE, seed0 = g.apex.seed();
  assert.equal(g.apex.seed(7), 7, "offline: seed(n) writes");
  try {
    g.sandbox.__TEST_MODE = false; np.active = () => true;
    const r = g.apex.seed(9);
    assert.equal(r.ok, false); assert.equal(r.error, "netplay_active");
    assert.equal(g.apex.seed(), 7, "an arg-gated hook still reads, and the refused write changed nothing");
    for (const k of ["setLap", "setSpeed", "jump", "step", "go", "reset"]) assert.equal(g.apex[k](1).error, "netplay_active", k);
    assert.ok(g.apex.info(), "readers stay open");
    // #10993: an arg-gated hook refuses when ANY argument is set (damage's write is its 2nd arg), and the mutators the
    // first gate missed — the lobby and fake-peer hooks spread into api included — refuse too.
    const refused = [["damage", [undefined, "reset"]], ["damage", [0, { sev: 1 }]], ["ersPlan", [["deploy", "save", "manual"]]],
      ["ersForecast", [{ reset: true }]], ["clearInput", []], ["ceremony", ["skip"]], ["flagHold", [true]], ["simTape", [true]],
      ["carRole", [0, { human: true }]], ["carInput", [0, null]], ["resim", [{}]], ["netStartArm", [0, 1]], ["netHostStart", []],
      ["netPeerSend", [{}]], ["netPeerEvent", ["x", {}]], ["netLoopback", [{}]], ["lobbyFake", [true]], ["lobbyPeerEvent", ["x", {}]]];
    for (const [k, args] of refused) assert.equal((g.apex[k](...args) || {}).error, "netplay_active", `${k}(${args.length} args)`);
    for (const k of ["damage", "ersPlan", "ceremony", "flagHold", "simTape", "carRoles", "world", "field"])
      assert.notEqual((g.apex[k]() || {}).error, "netplay_active", `${k}() with no argument still reads`);
    g.sandbox.__TEST_MODE = true;
    assert.equal(g.apex.seed(8), 8, "test mode bypasses the gate");
  } finally { np.active = wasActive; g.sandbox.__TEST_MODE = wasTest; }
  assert.equal(g.apex.seed(11), 11, "offline again: seed(n) writes");
  if (Number.isFinite(seed0)) g.apex.seed(seed0);
});

// #7445 (garage hooks into ApexCam, visorScene into the api literal): a carve keeps the DOCUMENTED surface too.
// The generated index in docs/DEBUG-HOOKS.md must list exactly the pinned keys, so a move that drops a hook from
// the parse (or leaves a stale row) fails here as well as in hooks-documented.test.mjs.
test("docs/DEBUG-HOOKS.md's generated index lists exactly the pinned hooks", () => {
  const doc = fs.readFileSync(new URL("../../docs/DEBUG-HOOKS.md", import.meta.url), "utf8");
  const a = doc.indexOf("<!-- GENERATED: hooks-table -->");
  const b = doc.indexOf("### Agent view surface", a);
  assert.ok(a >= 0 && b > a, "hooks-table block missing");
  const rows = [...doc.slice(a, b).matchAll(/^\| `(?:async )?([A-Za-z_$][\w$]*)/gm)].map(m => m[1]).sort();
  assert.deepEqual(rows, pinned);
});

/* curtain-vm.test.mjs — THE CURTAIN (#7706 phase 1, #7908) owns #game / #game-soft visibility.
 * @doc Source guard: no js/ file but js/ui/loading-screen.js writes `style.visibility`; the curtain's hold/shown/set/state contract in a VM with a mini DOM.
 * Before it, 12 visibility writes in game.js and experience.js each re-implemented
 * "may the canvas show?", and every entry path that forgot left a black window
 * (#6390, #7700). ~50 ms, no browser.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
function jsFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = dir + "/" + e.name;
    if (e.isDirectory()) { if (e.name !== "vendor") out.push(...jsFiles(rel)); }
    else if (e.name.endsWith(".js")) out.push(rel);
  }
  return out;
}

test("only the curtain writes style.visibility in js/ (#7908 source guard)", () => {
  const writes = [];
  for (const f of jsFiles("js")) {
    const src = read(f);
    for (const m of src.matchAll(/\.style\.visibility\s*=(?!=)/g)) writes.push(f + ":" + (src.slice(0, m.index).split("\n").length));
  }
  assert.equal(writes.length, 1, "exactly the curtain's own write; found " + writes.join(", "));
  assert.equal(writes[0].split(":")[0], "js/ui/loading-screen.js");
  // setProperty("visibility") is mirror-pass's measuring of its OWN element only.
  const props = jsFiles("js").filter((f) => /setProperty\(\s*["']visibility["']/.test(read(f)));
  assert.deepEqual(props, ["js/render/shared/mirror-pass.js"]);
});

function harness() {
  const nodes = {};
  const node = (id, extra) => (nodes[id] = Object.assign({ id, hidden: false, style: { visibility: "" }, dataset: {} }, extra));
  node("game"); node("game-soft"); node("loading", { hidden: true }); node("cs-cold", { hidden: true });
  let t = 1000;
  const ctx = vm.createContext({
    document: { getElementById: (id) => nodes[id] || null },
    performance: { now: () => t },
    LoadingCard: {},
    Log: { info() {}, warn() {} },
  });
  vm.runInContext(read("js/ui/loading-screen.js"), ctx, { filename: path.join(ROOT, "js/ui/loading-screen.js") });
  const curtain = vm.runInContext("LoadingScreen.curtain", ctx);
  return { nodes, curtain: { ...curtain, state: () => ({ ...curtain.state() }) }, tick: (ms) => { t += ms; } };
}

test("hold veils both canvases in lockstep; shown reveals them", () => {
  const h = harness();
  assert.equal(h.curtain.state().visible, true);
  h.curtain.hold("garage", "warming");
  assert.deepEqual([h.nodes.game.style.visibility, h.nodes["game-soft"].style.visibility], ["hidden", "hidden"]);
  h.tick(250);
  const s = h.curtain.state();
  assert.deepEqual(s, { visible: false, owner: "garage", why: "warming", heldMs: 250, cover: null },
    "nothing covers a bare hold: the uncovered case __apex.curtain() exposes");
  h.curtain.shown("garage", "preview");
  assert.deepEqual([h.nodes.game.style.visibility, h.nodes["game-soft"].style.visibility], ["", ""]);
  assert.deepEqual(h.curtain.state(), { visible: true, owner: "garage", why: "preview", heldMs: 0, cover: null });
});

test("set() is the per-frame form: a hold keeps its start until the owner changes; drift is repaired", () => {
  const h = harness();
  h.curtain.set(false, "menu", "veil");
  h.tick(100); h.curtain.set(false, "menu", "veil"); h.tick(100); h.curtain.set(false, "menu", "veil");
  assert.equal(h.curtain.state().heldMs, 200, "the same owner keeps the hold's clock");
  h.curtain.set(false, "intro", "veil");
  assert.equal(h.curtain.state().heldMs, 0, "a new owner restarts it");
  h.curtain.set(true, "render", "frame");
  assert.equal(h.nodes.game.style.visibility, "");
  // Something outside the curtain flipping an element is repaired on the next call.
  h.nodes["game-soft"].style.visibility = "hidden";
  h.curtain.set(true, "render", "frame");
  assert.equal(h.nodes["game-soft"].style.visibility, "");
});

test("state() names the DOM cover over a held canvas", () => {
  const h = harness();
  h.curtain.hold("intro", "card");
  h.nodes.loading.hidden = false; h.nodes.loading.dataset.phase = "build";
  assert.equal(h.curtain.state().cover, "loading:build");
  h.nodes.loading.hidden = true; h.nodes["cs-cold"].hidden = false;
  assert.equal(h.curtain.state().cover, "garage-cold");
  h.curtain.shown("garage", "entry");
  assert.equal(h.curtain.state().cover, null, "a visible canvas reports no cover");
});

test("bind() swaps the element lookups (game.js: #game-soft only on a soft-presenting backend)", () => {
  const h = harness();
  const mine = { style: { visibility: "" } };
  h.curtain.bind({ canvas: () => mine, soft: () => null });
  h.curtain.hold("garage", "warming");
  assert.equal(mine.style.visibility, "hidden");
  assert.equal(h.nodes.game.style.visibility, "", "the default lookup is replaced");
  assert.equal(h.nodes["game-soft"].style.visibility, "", "no soft overlay bound: not touched");
});

test("__apex.curtain() reads the live curtain after a game VM boot", async () => {
  const { createRequire } = await import("node:module");
  const { createGame } = createRequire(import.meta.url)("../../tools/lib/game-vm.cjs");
  const g = await createGame({ storage: { trackId: "monza" } });
  try {
    const s = g.apex.curtain();
    assert.ok(s && typeof s.visible === "boolean" && typeof s.heldMs === "number", JSON.stringify(s));
  } finally { g.close(); }
});

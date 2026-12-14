/* hud-arrange-create.test.mjs — the REAL ARRANGE HUD path in a Node VM (#9270). No fake make and no fake editor:
 * DockLayout.arrangeDoor's first tap evaluates the very files it asks the ScriptLoader for (js/ui/hud-arrange.js
 * and its lazy partner), calls the real HudArrange.create(G) and opens the editor. G is fakeG: it refuses any
 * member that types/game-ctx.d.ts does not declare, and check-gctx holds that interface to the real G on the
 * tip. So a lazy file reading a G member that #9253 (G.hudPrefs, gMembers -3) or any later carve removed fails
 * here, not as a dead button on Bryce's phone. The door's failure paths: hud-arrange-door.test.mjs.
 * Run: node --test tests/unit/hud-arrange-create.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { loadUiShape } from "../helpers/ui-shape-load.mjs";
import { makeDom } from "../helpers/mini-dom.mjs";
import { fakeG, gameCtxMembers } from "../helpers/fake-g.mjs";
import { loadJs } from "../../tools/lib/game-vm.cjs";

const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const run = (ctx, f) => loadJs(ctx, f, { constToVar: true });
/** The eager modules the page loads before the door: the HUD policy and the door itself. */
const EAGER = ["js/camera/cam-groups.js", "js/ui/hud-layout-editor.js", "js/ui/hud-layout-pack.js", "js/ui/hud-layout.js", "js/ui/dock-layout.js"];

function page() {
  const dom = makeDom(), warns = [], infos = [], loaded = [];
  const ctx = {
    document: dom.document, window: {}, Event: class { constructor(type) { this.type = type; } },
    Log: { info: (...a) => infos.push(a.join(" ")), warn: (...a) => warns.push(a.join(" ")), debug() {}, enabled: () => false },
    M4: { clamp: (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v) },
    GameStore: { store: { get: (_k, d) => d, set() {} } },
    requestAnimationFrame: () => 0, cancelAnimationFrame() {}, setTimeout, clearTimeout, queueMicrotask,
    // The lazy loader evaluates exactly the files the door names, like ScriptLoader does in the page.
    ScriptLoader: { create: () => ({ load: async (files) => { for (const f of files) { loaded.push(f); run(ctx, f); } return true; } }) },
  };
  vm.createContext(ctx);
  loadDom(ctx);
  loadUiShape(ctx);
  vm.runInContext("(function (window) {\n" + read("js/ui/setting-row.js") + "\n}).call(this, this);", ctx, { filename: absSrc("js/ui/setting-row.js") });
  for (const f of EAGER) run(ctx, f);
  const host = dom.byId("pm-hud-details");
  host.appendChild(dom.byId("pm-hud-details-sum"));
  dom.byId("pmsettings");
  // game.js's literal-id lookup: null for an id the page has not built (mini-dom's getElementById would invent it).
  const G = fakeG({ $: (id) => (dom.has(id) ? dom.byId(id) : null) });
  return { ctx, dom, G, warns, infos, loaded };
}

test("the lazy ARRANGE HUD files read only G members the tip's G declares (#9253 ruled out)", () => {
  const members = gameCtxMembers();
  assert.ok(members.has("$") && members.size > 100, "GameCtx parsed from types/game-ctx.d.ts");
  const h = page();
  h.ctx.DockLayout.arrangeDoor(h.G, () => null).onclick();   // only to learn the file list the door asks for
  return new Promise((r) => setTimeout(r, 0)).then(() => {
    assert.equal(h.loaded[0], "js/ui/hud-arrange.js", "the door lazy-loads hud-arrange.js");
    for (const f of h.loaded) {
      const src = read(f);
      const reads = [...src.matchAll(/\bG\.([A-Za-z_$][\w$]*)/g)].map((m) => m[1]);
      for (const m of src.matchAll(/\b(?:const|let|var)\s*\{([^{}]*)\}\s*=\s*G\b/g)) reads.push(...m[1].split(",").map((s) => s.split(":")[0].trim()).filter(Boolean));
      const missing = [...new Set(reads)].filter((k) => !members.has(k));
      assert.deepEqual(missing, [], `${f} reads G members the real G no longer has`);
    }
  });
});

test("the real door loads the real editor, runs HudArrange.create(G) once and opens it (#9270)", async () => {
  const h = page();
  assert.equal(typeof h.ctx.HudArrange, "undefined", "hud-arrange.js stays lazy: nothing defines it at boot");
  const btn = h.ctx.DockLayout.arrangeDoor(h.G, () => h.ctx.HudArrange.create(h.G));
  assert.equal(btn.id, "pm-hud-arrange");
  btn.onclick();
  assert.equal(btn.getAttribute("aria-busy"), "true");
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(h.loaded, ["js/ui/hud-arrange.js", "js/ui/arrange-number.js", "js/race/retired-card.js"]);
  assert.equal(typeof h.ctx.HudArrange?.create, "function");
  assert.deepEqual(h.warns, [], "no 'did not load' warning: create(G) returned an editor");
  assert.equal(h.infos.filter((s) => s.includes("HudArrange.create")).length, 1, "create ran once");
  assert.equal(btn.getAttribute("aria-busy"), null);
  assert.equal(btn.getAttribute("aria-pressed"), "true", "the editor is open");
  btn.onclick();
  assert.equal(btn.getAttribute("aria-pressed"), "false", "a second tap closes the same editor");
  assert.equal(h.loaded.length, 3, "and fetches nothing again");
});

// fx-low-lookup.test.mjs — one graphics-low check and one full-screen fx canvas finder,
// shared by js/fx/droplets.js (the owner) and js/fx/visor-optics.js (call time).
// Run: node --test tests/unit/fx-low-lookup.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedLog } from "../helpers/seed-log.mjs";

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

function boot(gfx) {
  const ctx = vm.createContext({
    Math, Float32Array, Uint8Array, Object,
    document: { getElementById() { return null; }, createElement() { return null; } },
    window: {},
  });
  if (gfx !== "absent") ctx.GfxQuality = { current: () => gfx };
  seedLog(ctx);
  return vm.runInContext(read("js/fx/droplets.js") + ";Droplets", ctx, { filename: absSrc("js/fx/droplets.js") });
}

function fakeDoc() {
  const nodes = new Map();
  const created = [];
  const inserts = [];
  const parent = {
    insertBefore(node, before) {
      inserts.push({
        id: node.id,
        hidden: node.hidden,
        aria: node.attrs["aria-hidden"],
        before: before ? before.id : null,
      });
      nodes.set(node.id, node);
      node.parentNode = parent;
    },
  };
  const game = { id: "game", nextSibling: { id: "after-game" }, parentNode: parent };
  nodes.set("game", game);
  const document = {
    getElementById: (id) => nodes.get(id) || null,
    createElement: () => {
      const el = {
        id: "", hidden: false, attrs: {}, parentNode: null,
        setAttribute(k, v) { el.attrs[k] = v; },
        getContext: () => ({}),
      };
      created.push(el);
      return el;
    },
  };
  return { document, created, inserts, nodes, game, parent };
}

function bootFinder(document) {
  const ctx = vm.createContext({ Math, Float32Array, Uint8Array, Object, document, window: {} });
  seedLog(ctx);
  return vm.runInContext(read("js/fx/droplets.js") + ";Droplets", ctx, { filename: absSrc("js/fx/droplets.js") });
}

test("low() is false without GfxQuality and true only when current() is low", () => {
  const rows = [
    ["absent", false],
    ["low", true],
    ["medium", false],
    ["high", false],
  ];
  for (const [gfx, want] of rows) {
    assert.equal(boot(gfx).low(), want, `GfxQuality ${gfx}`);
  }
});

test("each fx canvas is created once, after its anchor, with its own id", () => {
  const drops = fakeDoc();
  const D = bootFinder(drops.document);
  const first = D.lookupFxCanvas("fx-droplets", { after: ["game"] });
  const second = D.lookupFxCanvas("fx-droplets", { after: ["game"] });
  assert.equal(second, first, "a second lookup returns the canvas already in the document");
  assert.equal(drops.created.length, 1, "fx-droplets is built once");
  assert.deepEqual(drops.inserts, [{ id: "fx-droplets", hidden: true, aria: "true", before: "after-game" }]);

  const visor = fakeDoc();
  const dropsEl = { id: "fx-droplets", nextSibling: { id: "after-drops" }, parentNode: visor.parent };
  visor.nodes.set("fx-droplets", dropsEl);
  const V = bootFinder(visor.document);
  const built = V.lookupFxCanvas("fx-visor", { after: ["fx-droplets", "game"] });
  const again = V.lookupFxCanvas("fx-visor", { after: ["fx-droplets", "game"] });
  assert.equal(again, built);
  assert.equal(visor.created.length, 1, "fx-visor is built once");
  assert.deepEqual(visor.inserts, [{ id: "fx-visor", hidden: true, aria: "true", before: "after-drops" }]);

  const onlyGame = fakeDoc();
  const G = bootFinder(onlyGame.document);
  G.lookupFxCanvas("fx-visor", { after: ["fx-droplets", "game"] });
  assert.deepEqual(onlyGame.inserts, [{ id: "fx-visor", hidden: true, aria: "true", before: "after-game" }]);
});

// #12885 m2: the finder looked up #fx-droplets for any id but "fx-visor", then named a built canvas after id.
test("lookupFxCanvas finds the element with the id it was asked for", () => {
  const doc = fakeDoc();
  const dropsEl = { id: "fx-droplets", nextSibling: null, parentNode: doc.parent };
  doc.nodes.set("fx-droplets", dropsEl);
  const D = bootFinder(doc.document);
  assert.equal(D.lookupFxCanvas("fx-droplets", { after: ["game"] }), dropsEl);
  const other = D.lookupFxCanvas("x", { after: ["game"] });
  assert.notEqual(other, dropsEl, "an unknown id does not return #fx-droplets");
  assert.equal(other.id, "x");
  const xEl = { id: "x" };
  doc.nodes.set("x", xEl);
  assert.equal(D.lookupFxCanvas("x"), xEl, "an existing #x is found, not rebuilt");
});

test("_low and _lookup are each defined once across the two fx files", () => {
  const both = read("js/fx/droplets.js") + "\n" + read("js/fx/visor-optics.js");
  assert.equal(both.split("function _low(").length - 1, 1);
  assert.equal(both.split("function _lookup(").length - 1, 1);
  const visor = read("js/fx/visor-optics.js");
  assert.equal(visor.split("owner.low()").length - 1, 1);
  assert.equal(visor.split("owner.lookupFxCanvas(").length - 1, 1);
  // #12490 F2: the fallback BODY was a copy of lookupFxCanvas. The finder's insertion rule lives in droplets.js only;
  // visor-optics.js builds one canvas itself, its bend displacement map (_bendMap), and inserts none.
  assert.equal(visor.split('createElement("canvas")').length - 1, 1, "only the bend map: no finder copy");
  assert.match(visor, /_bendMap = document\.createElement\("canvas"\)/);
  for (const copy of ["insertBefore(", "cv.setAttribute(", "cv.id = id"]) assert.ok(!visor.includes(copy), copy);
});

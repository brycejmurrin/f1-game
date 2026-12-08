/* SettingRow.fromSchema / schemaValues (#7923 m19, #6545 P6): a settings row's
 * options come from its SettingsExport.SPEC `oneOf`, the list the store
 * validates against. Runs the REAL setting-row.js and the REAL SPEC over a
 * mini DOM, and pins the menu rows whose hand lists the schema reproduces.
 *
 * Run: node --test tests/unit/setting-row-from-schema.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { withM4 } from "../helpers/mat4-vm.mjs";
import { read } from "../helpers/root.mjs";

const asVar = (f) => read(f).replace(/^const\b/gm, "var");

function el(tagName) {
  const attrs = new Map();
  const node = {
    tagName, children: [], disabled: false, value: "", textContent: "",
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    setAttribute: (k, v) => attrs.set(k, String(v)),
    appendChild(c) { node.children.push(c); return c; },
    replaceChildren() { node.children = []; },
  };
  return node;
}

function load({ spec = true } = {}) {
  const document = { getElementById: () => null, createElement: (t) => el(t.toUpperCase()) };
  const ctx = withM4({ document, Object, Array, String, Number, Math, JSON, Map, Set, Error });
  ctx.window = ctx;
  vm.runInContext(asVar("js/ui/setting-row.js"), ctx, { filename: absSrc("js/ui/setting-row.js") });
  if (spec) vm.runInContext(asVar("js/ui/settings-export.js"), ctx, { filename: absSrc("js/ui/settings-export.js") });
  return vm.runInContext("SettingRow", ctx);
}

const plain = (v) => JSON.parse(JSON.stringify(v));

test("schemaValues: the SPEC oneOf, upper-cased, in SPEC order", () => {
  const M = load();
  assert.deepEqual(plain(M.schemaValues("pauseSide")), [["centre", "CENTRE"], ["left", "LEFT"], ["right", "RIGHT"]]);
});

test("schemaValues: names relabel one value and leave the rest", () => {
  const M = load();
  assert.deepEqual(plain(M.schemaValues("motion", { reduce: "ON" })),
    [["auto", "AUTO"], ["reduce", "ON"], ["off", "OFF"], ["on", "ON"]]);
});

test("schemaValues: null for an unknown key, a row without oneOf, or no SettingsExport loaded", () => {
  const M = load();
  assert.equal(M.schemaValues("noSuchKey"), null);
  assert.equal(M.schemaValues("volMusic"), null);
  assert.equal(load({ spec: false }).schemaValues("pauseSide"), null);
});

test("fromSchema builds the same row build() does, with the schema's options", () => {
  const M = load();
  const r = M.fromSchema("pauseConfirm", "pm-pauseconfirm", "CONFIRM QUIT");
  const b = M.build("pm-pauseconfirm", "CONFIRM QUIT", [["on", "ON"], ["off", "OFF"]]);
  assert.deepEqual(plain(r.values), [["on", "ON"], ["off", "OFF"]]);
  const shape = (x) => ({
    id: x.row.id, cls: x.row.className, label: x.label.textContent, sel: x.sel.id,
    opts: x.sel.children.map((o) => [o.value, o.textContent, o.disabled]),
    prev: x.prev.getAttribute("aria-label"), next: x.next.getAttribute("aria-label"),
  });
  assert.deepEqual(shape(r), shape(b));
});

test("fromSchema refuses a key with no oneOf rather than build an empty row", () => {
  const M = load();
  assert.throws(() => M.fromSchema("volMusic", "x", "X"), /no SPEC oneOf for volMusic/);
});

/* The menu rows whose hand-written option lists equal the schema's today
   (2026-12-08, tip c5dd6935): each is a row fromSchema can build with no DOM change.
   A row whose list drifts from SPEC fails here, naming the key. */
const LISTS = [
  ["js/ui/pause-opts.js", "LAYOUTS", "pauseLayout"],
  ["js/ui/pause-opts.js", "SIDES", "pauseSide"],
  ["js/ui/pause-opts.js", "DIMS", "pauseDim"],
  ["js/ui/pause-opts.js", "CONFIRMS", "pauseConfirm"],
  ["js/ui/title-fx.js", "INTROS", "titleIntro"],
  ["js/ui/title-fx.js", "WASHES", "menuWash"],
  ["js/ui/title-fx.js", "ARTS", "titleArt"],
  ["js/ui/title-fx.js", "BUTTON_STYLES", "titleButtonStyle"],
];

test("menu option lists the schema reproduces (pause menu, title screen)", () => {
  const M = load();
  for (const [file, name, k] of LISTS) {
    const m = read(file).match(new RegExp(`const ${name} = (\\[.*\\]);`));
    assert.ok(m, `${file}: const ${name} not found`);
    assert.deepEqual(plain(M.schemaValues(k)), JSON.parse(m[1]), `${k} (${file} ${name})`);
  }
});

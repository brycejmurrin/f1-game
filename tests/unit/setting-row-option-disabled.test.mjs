/* setting-row optionDisabled — the fill() cache key must follow the DOM it
 * describes. fill() skips a rebuild when the "value=label!" key is unchanged;
 * optionDisabled() flips an option's disabled flag in place, so a key left
 * behind made the next paint with the original list a no-op and the option
 * kept the wrong state (#7497 row 13). Runs the REAL module over a mini DOM.
 *
 * Run: node --test tests/unit/setting-row-option-disabled.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { absSrc } from "../helpers/abs-src.mjs";
import { loadDom } from "../helpers/dom-vm.mjs";
import { ROOT } from "../helpers/root.mjs";

const FILE = "js/ui/setting-row.js";
const SRC = fs.readFileSync(path.join(ROOT, FILE), "utf8").replace(/^const\b/gm, "var");

function el(tagName) {
  const attrs = new Map(), listeners = new Map();
  const node = {
    tagName, children: [], disabled: false, value: "", textContent: "",
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    setAttribute: (k, v) => attrs.set(k, String(v)),
    appendChild(c) { node.children.push(c); return c; },
    replaceChildren() { node.children = []; },
    addEventListener(type, handler) { listeners.set(type, [...(listeners.get(type) || []), handler]); },
    dispatchEvent(event) { for (const handler of listeners.get(event.type) || []) handler(event); },
  };
  return node;
}

function load() {
  const host = el("DIV"), sel = el("SELECT");
  host.id = "row"; host.children.push(sel);
  const document = { getElementById: (id) => (id === "row" ? host : null), createElement: (t) => el(t.toUpperCase()) };
  const ctx = vm.createContext({ document, Object, Array, String, Number, Math, JSON });
  ctx.window = ctx;
  loadDom(ctx);
  vm.runInContext(SRC, ctx, { filename: absSrc(FILE) });
  return { M: vm.runInContext("SettingRow", ctx), sel };
}

const opt = (sel, v) => sel.children.find((o) => o.value === v);

test("optionDisabled clears the fill key, so a repaint with the original list restores it", () => {
  const { M, sel } = load();
  const values = [["a", "A"], ["b", "B", true]];
  M.paint("row", "a", values);
  assert.equal(opt(sel, "b").disabled, true);
  M.optionDisabled("row", "b", false);
  assert.equal(opt(sel, "b").disabled, false);
  assert.equal(sel._srKey, null, "the key no longer describes the DOM");
  M.paint("row", "a", values);
  assert.equal(opt(sel, "b").disabled, true, "the caller's list wins again");
});

test("an overlay disable on every sync keeps the key: no rebuild per sync (audio/panel.js as-src)", () => {
  const { M, sel } = load();
  const values = [["builtin", "BUILT-IN"], ["user", "MY MUSIC"]];
  M.paint("row", "builtin", values);
  M.optionDisabled("row", "user", true);
  const node = opt(sel, "user");
  M.paint("row", "builtin", values);
  M.optionDisabled("row", "user", true);
  assert.equal(opt(sel, "user"), node, "the option nodes were not replaced");
  assert.equal(node.disabled, true);
});

test("optionDisabled that changes nothing keeps the key (no needless rebuild)", () => {
  const { M, sel } = load();
  M.paint("row", "a", [["a", "A"], ["b", "B"]]);
  const key = sel._srKey;
  M.optionDisabled("row", "b", false);
  assert.equal(sel._srKey, key);
});

test("setting rows scan direct options using the latest model and preserve repaint and write rules", () => {
  const { M, sel } = load();
  let model = "missing", log = [];
  const values = [["first", "FIRST"], ["disabled", "DISABLED", true], ["last", "LAST"]];
  const read = () => { log.push("read"); return model; };
  const write = (value) => { log.push(["write", value]); model = value; };
  const press = (key) => {
    const event = { type: "keydown", key, preventDefault() { this.defaultPrevented = true; } };
    sel.dispatchEvent(event);
    assert.equal(event.defaultPrevented, true);
    const trace = log;
    log = [];
    return trace;
  };
  M.wire("row", { values, read, write });
  sel.addEventListener("input", () => log.push("input"));
  sel.addEventListener("change", () => log.push("change"));
  const group = el("OPTGROUP");
  group.appendChild({ tagName: "OPTION", value: "grouped", disabled: false });
  sel.appendChild(group);
  log = [];

  assert.deepEqual(press("ArrowLeft"), ["read", ["write", "last"], "read"], "unlisted wrap-left starts at the last direct option");
  assert.deepEqual(press("ArrowRight"), ["read", ["write", "first"], "read"]);
  sel.children.splice(1, 0, { tagName: "OPTION", value: "first", disabled: false });
  assert.deepEqual(press("ArrowRight"), ["read", "read"], "equal values consume the step without a write or events");

  model = "missing";
  M.wire("row", { read, write, wrap: false });
  sel.value = "stale";
  log = [];
  assert.deepEqual(press("ArrowLeft"), ["read", "read"], "unlisted non-wrap-left stops and repaints");
  assert.equal(sel.value, "missing");
  assert.deepEqual(press("ArrowRight"), ["read", ["write", "first"], "read"]);
  for (const child of sel.children) if (child.tagName === "OPTION") child.disabled = true;
  sel.value = "held";
  assert.deepEqual(press("ArrowRight"), [], "all direct options disabled skips reads and repaint even with an enabled optgroup child");
  assert.equal(sel.value, "held");
});

// saveDelta (#7923 m19): the one "null at default" saver — a value at its shipped default stores
// null so a later default change reaches the player; any other value is stored as given.
test("saveDelta stores null at default and the value otherwise", () => {
  const { M } = load(), writes = [];
  const store = { set: (k, v) => writes.push([k, v]) };
  M.saveDelta(store, "hudScale", 100, true);
  M.saveDelta(store, "hudScale", 115, false);
  M.saveDelta(store, "looks", { a: 1 }, false);
  assert.deepEqual(JSON.parse(JSON.stringify(writes)), [["hudScale", null], ["hudScale", 115], ["looks", { a: 1 }]]);
});

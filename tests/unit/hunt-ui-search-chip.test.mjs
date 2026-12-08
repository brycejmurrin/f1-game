/* SettingsSearch.reveal: a "-" or "_" query names its chip the way find() matched the row (hunt-ui-r1208). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
const read = (p) => fs.readFileSync(new URL("../../" + p, import.meta.url), "utf8");
function boot() {
  const document = { activeElement: null, readyState: "loading", addEventListener() {}, querySelectorAll: () => [], querySelector: () => null, getElementById: () => null };
  const ctx = vm.createContext({ document, window: {}, Log: { info() {}, warn() {} }, SaveSchemaRegistry: { settingsSpec: [] } });
  vm.runInContext(read("js/ui/settings-search.js") + ";this.Search=SettingsSearch;", ctx, { filename: absSrc("js/ui/settings-search.js") });
  const chip = (text) => {
    const b = { tagName: "BUTTON", disabled: false, textContent: text, getAttribute: () => null, closest: () => null,
      focus() { document.activeElement = b; }, scrollIntoView() {} };
    return b;
  };
  const chips = ["Mix environments", "Night garage", "Pit lane"].map(chip);
  const group = { tagName: "DIV", parentElement: null, closest: () => null,
    querySelectorAll: (sel) => (sel === "button" ? chips : []), querySelector: () => chips[0] };
  return { Search: ctx.Search, document, chips, group };
}
test("a spaced query focuses the named chip (#8339 baseline)", () => {
  const h = boot();
  assert.equal(h.Search.reveal(h.group, "night garage"), true);
  assert.equal(h.document.activeElement, h.chips[1]);
});
for (const [query, at] of [["night-garage", 1], ["pit_lane", 2], ["Night-Garage", 1]]) {
  test(`"${query}" focuses its chip, not the group's first`, () => {
    const h = boot();
    assert.equal(h.Search.reveal(h.group, query), true);
    assert.equal(h.document.activeElement, h.chips[at]);
  });
}

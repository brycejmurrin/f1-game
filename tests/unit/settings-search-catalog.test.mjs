/* settings-search-catalog — #7923 m17 (#6545 P4): SettingsSearch.CATALOG is derived.
 *
 * A setting's search words live on its SPEC row (`search: [id, label, page, aliases]`,
 * js/ui/settings-export.js, read through SaveSchemaRegistry.settingsSpec); settings-search.js
 * keeps the display ORDER ("id#target": the #pmsettings target stays with the panel's owner,
 * dom-ownership.test.mjs) and the NAV_ONLY rows (panels, actions, tools with no settings key). The derived
 * catalog must equal tests/data/settings-search-catalog.json row for row, in order: find()
 * lists rows in that order and keeps the first row per page#target.
 *
 * Run: node --test tests/unit/settings-search-catalog.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { read } from "../helpers/root.mjs";

const PIN = JSON.parse(read("tests/data/settings-search-catalog.json")).rows;

function boot({ spec = true } = {}) {
  const ctx = vm.createContext({ console, Log: { info() {}, warn() {} } });
  const files = [...(spec ? ["js/core/mat4.js", "js/career/save-migrate.js", "js/core/save-schema-registry.js", "js/ui/settings-export.js"] : []), "js/ui/settings-search.js"];
  for (const rel of files) vm.runInContext(read(rel), ctx, { filename: absSrc(rel) });
  return vm.runInContext("({ search: SettingsSearch, spec: typeof SettingsExport === 'undefined' ? null : SettingsExport.SPEC })", ctx);
}
// JSON round trip: rows from the vm realm carry its Array prototype.
const tuple = (r) => JSON.parse(JSON.stringify([r.id, r.label, r.page, r.target, r.aliases]));
const plain = (cat) => Array.from(cat, tuple);

test("the derived CATALOG equals the pinned rows, in order", () => {
  assert.deepEqual(plain(boot().search.CATALOG), PIN);
});

test("every schema search row is reached through its SPEC key, once", () => {
  const { search, spec } = boot();
  const rows = spec.filter((r) => r.search);
  assert.ok(rows.length >= 40, "most catalog rows are settings, so they live on SPEC");
  for (const r of rows) {
    for (const t of Array.isArray(r.search[0]) ? r.search : [r.search]) {
      assert.equal(t.length, 4, r.k + ": a search row is [id, label, page, aliases]; its target lives in SettingsSearch ORDER");
      assert.equal(search.CATALOG.filter((c) => c.id === t[0]).length, 1, t[0] + " appears once (name it in SettingsSearch ORDER as \"id#target\")");
    }
  }
  const ids = search.CATALOG.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length, "catalog ids are unique");
});

test("a SPEC row's words meet its ORDER target; a row ORDER does not name is not searchable", () => {
  const ctx = vm.createContext({ console, Log: { info() {}, warn() {} } });
  ctx.SaveSchemaRegistry = { settingsSpec: [{ k: "manual", search: ["gears", "Brand new", "display", "fresh"] },
    { k: "zzNew", search: ["zz-new", "Unlisted", "display", "orphan"] }] };
  vm.runInContext(read("js/ui/settings-search.js"), ctx, { filename: absSrc("js/ui/settings-search.js") });
  const cat = vm.runInContext("SettingsSearch.CATALOG", ctx);
  assert.deepEqual(tuple(cat.find((r) => r.id === "gears")), ["gears", "Brand new", "display", "pm-gears-sel", "fresh"]);
  assert.equal(vm.runInContext("SettingsSearch.find('brand new')[0].id", ctx), "gears");
  assert.equal(cat.some((r) => r.id === "zz-new"), false);
});

test("before SPEC loads, the catalog holds only NAV_ONLY rows and is not cached", () => {
  const ctx = vm.createContext({ console, Log: { info() {}, warn() {} } });
  for (const rel of ["js/core/mat4.js", "js/career/save-migrate.js", "js/core/save-schema-registry.js", "js/ui/settings-search.js"]) vm.runInContext(read(rel), ctx, { filename: absSrc(rel) });
  const navOnly = vm.runInContext("SettingsSearch.CATALOG", ctx).map((r) => r.id);
  assert.ok(navOnly.length > 0 && navOnly.length < PIN.length);
  assert.ok(navOnly.includes("practice") && !navOnly.includes("gears"));
  vm.runInContext(read("js/ui/settings-export.js"), ctx, { filename: absSrc("js/ui/settings-export.js") });
  assert.deepEqual(plain(vm.runInContext("SettingsSearch.CATALOG", ctx)), PIN, "SPEC loading later fills the catalog");
});

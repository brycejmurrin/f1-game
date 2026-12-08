// #7151 (#6863 item 3) characterization: CareerTeamIdentity.value() hands back a
// DEEP copy of the cleaned customTeam / paint rows, never the sanitiser's object.
// Pinned before team-identity.js dropped its local `clone` for SaveMigrate.cloneJson.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { absSrc } from "../helpers/abs-src.mjs";
import { seedSaveMigrate } from "../helpers/seed-save-migrate.mjs";

const root = path.resolve(new URL("../..", import.meta.url).pathname);
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

function load({ settingsExport } = {}) {
  const ctx = vm.createContext({ console, Log: { info() {}, warn() {}, debug() {} } });
  ctx.window = ctx;
  for (const f of ["js/core/mat4.js", "js/core/hash32.js", "js/physics/consts.js", "js/data/teams.js"]) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  seedSaveMigrate(ctx);
  if (settingsExport) ctx.SettingsExport = settingsExport;
  vm.runInContext(read("js/career/team-identity.js"), ctx, { filename: absSrc("js/career/team-identity.js") });
  return { T: vm.runInContext("CareerTeamIdentity", ctx), Teams: vm.runInContext("Teams", ctx) };
}

const team = { id: "custom", name: "ALPHA", short: "ALP", color: [1, 0, 0], color2: [0, 0, 1], drivers: [{ name: "You", code: "YOU", num: 44 }] };

test("customTeam without SettingsExport: a deep copy of Teams.sanitizeCustom", () => {
  const { T, Teams } = load();
  const out = T.value("customTeam", team);
  assert.deepEqual(JSON.parse(JSON.stringify(out)), JSON.parse(JSON.stringify(Teams.sanitizeCustom(team))));
  assert.notEqual(out, team);
  out.color[0] = 0.5;
  assert.equal(T.value("customTeam", team).color[0], 1, "a caller's edit never reaches the next read");
});

test("with SettingsExport.garageValue: the cleaned value is cloned, undefined passes through", () => {
  const cleaned = { rows: [{ id: "a", c1: [0, 0, 0] }] };
  const { T } = load({ settingsExport: { garageValue: (k) => (k === "customTeam" ? cleaned : undefined) } });
  const out = T.value("customTeam", team);
  assert.deepEqual(JSON.parse(JSON.stringify(out)), cleaned);
  assert.notEqual(out, cleaned, "never the sanitiser's own object");
  assert.notEqual(out.rows, cleaned.rows, "nested arrays are copied too");
  assert.equal(T.value("livery.custom", "x"), undefined);
  assert.equal(T.value("bogus", team), undefined, "an unknown key");
  assert.equal(T.value("customTeam", null), null);
});

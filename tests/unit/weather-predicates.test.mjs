// #7927 row 10 — M4.isWet / isRain / isStorm over the session weather enum.
// Run: node --test tests/unit/weather-predicates.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { absSrc } from "../helpers/abs-src.mjs";

const ctx = vm.createContext({});
vm.runInContext(readFileSync(new URL("../../js/core/mat4.js", import.meta.url), "utf8"), ctx, { filename: absSrc("js/core/mat4.js") });
const { isWet, isRain, isStorm } = vm.runInContext("M4", ctx);

// dry / wet / rain / storm / fog / overcast. A storm is rain, and rain is wet.
const TABLE = {
  dry:      { wet: false, rain: false, storm: false },
  wet:      { wet: true,  rain: false, storm: false },
  rain:     { wet: true,  rain: true,  storm: false },
  storm:    { wet: true,  rain: true,  storm: true },
  fog:      { wet: false, rain: false, storm: false },
  overcast: { wet: false, rain: false, storm: false },
};

test("isWet / isRain / isStorm truth table", () => {
  for (const weather of Object.keys(TABLE)) {
    const row = TABLE[weather];
    assert.equal(isWet(weather), row.wet, weather + " wet");
    assert.equal(isRain(weather), row.rain, weather + " rain");
    assert.equal(isStorm(weather), row.storm, weather + " storm");
  }
});

// gpu-census weather (#7835 census): a push request's `weather` reaches every game check as --weather,
// and gpu-game-check.mjs hands it to __apex.race(track, tod, weather) (js/agent/apex.js race()).

import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import cp from "node:child_process";
import path from "node:path";
import { parse as parseYAML } from "yaml";
import { gpuWorkflow } from "../helpers/ci-workflow.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { WEATHERS, parseWeather, raceArgs } from "../../tools/lib/census-entry.mjs";

test("gpu-census plans a request's weather and threads it to the four control legs", () => {
  const wf = parseYAML(gpuWorkflow);
  assert.equal(wf.jobs.plan.outputs.weather, "${{ steps.split.outputs.weather }}");
  assert.equal(wf.jobs.census.env.CENSUS_WEATHER, "${{ needs.plan.outputs.weather }}");
  assert.ok(!Object.hasOwn(wf.on.workflow_dispatch.inputs, "weather"), "push requests only: the dispatch form is left alone");
  const legs = wf.jobs.census.steps.filter((s) => /^Game check — (three\.js \/ WebGPU|three\.js \/ WebGL2 \(control\)|GLX|WGX)/.test(s.name || "") && !/first and second launch/.test(s.name));
  assert.equal(legs.length, 4);
  assert.deepEqual(legs.filter((s) => /\$\{CENSUS_WEATHER:\+--weather "\$CENSUS_WEATHER"\}/.test(s.run)).map((s) => s.name), legs.map((s) => s.name),
    "every control leg carries the weather");
  // The validate step's and the split step's allowlists are the tool's (tools/lib/census-entry.mjs WEATHERS).
  const validate = wf.jobs.plan.steps.find((s) => s.id === "validate");
  const list = (run) => JSON.parse((run.match(/\[("dry"[^\]]*)\]/) || [, ""])[0].replace(/\(/g, "[").replace(/\)/g, "]") || "null");
  assert.deepEqual(list(validate.run), WEATHERS);
  // The split step, executed: a request's weather is printed, an unknown one and an absent one are empty.
  const split = wf.jobs.plan.steps.find((s) => s.id === "split");
  const py = split.run.slice(split.run.indexOf("\n", split.run.indexOf("<<'PY'")) + 1).split("\nPY")[0];
  const dir = mkTmpDir("census-weather-");
  const outOf = (req) => {
    if (req) { fs.mkdirSync(path.join(dir, ".github"), { recursive: true }); fs.writeFileSync(path.join(dir, ".github/gpu-census-request.json"), JSON.stringify(req)); }
    const r = cp.spawnSync("python3", ["-c", py], { cwd: dir, encoding: "utf8", env: { PATH: process.env.PATH, EVENT: req ? "push" : "workflow_dispatch" } });
    if (r.error) return null;   // no python3: the static checks above still hold
    assert.equal(r.status, 0, r.stderr);
    return Object.fromEntries(r.stdout.trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  };
  try {
    const d = outOf(null);
    if (d === null) return;
    const split2 = wf.jobs.plan.steps.find((x) => x.id === "split");
    assert.deepEqual(JSON.parse("[" + split2.run.match(/wx if wx in \(([^)]*)\)/)[1] + "]"), WEATHERS);
    assert.equal(d.weather, "", "a dispatch or schedule keeps the game's default weather");
    assert.equal(outOf({ weather: "rain" }).weather, "rain");
    assert.equal(outOf({ weather: "rain; echo x=y" }).weather, "", "an unknown weather is dropped, never echoed");
    assert.equal(outOf({ track: "spa" }).weather, "");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("gpu-game-check --weather: parsed, then the third argument of __apex.race", () => {
  assert.equal(parseWeather(undefined), ""); assert.equal(parseWeather(""), "");
  for (const w of WEATHERS) assert.equal(parseWeather(w), w);
  assert.equal(parseWeather("snow"), null);
  // race(t) exactly as every census before; a weather alone passes the game's default time of day.
  assert.deepEqual(raceArgs("monza", "", ""), ["monza"]);
  assert.deepEqual(raceArgs("monza", "dusk", ""), ["monza", "dusk"]);
  assert.deepEqual(raceArgs("monza", "", "rain"), ["monza", "default", "rain"]);
  assert.deepEqual(raceArgs("monza", "day", "rain"), ["monza", "day", "rain"]);
  // A bad value exits 2 before any browser starts.
  const r = cp.spawnSync(process.execPath, [new URL("../../tools/gfx/gpu-game-check.mjs", import.meta.url).pathname, "monza", "--weather", "snow"], { encoding: "utf8", timeout: 20000 });
  assert.equal(r.status, 2, r.stderr);
  assert.equal(r.stderr.trim(), "gpu-game-check: --weather snow is not " + WEATHERS.join("|"));
});

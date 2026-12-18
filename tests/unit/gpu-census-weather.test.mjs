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

// Runs the step's own script against a fake `gh` that logs each call (args split by \x1f, calls by \x1e: a body
// has newlines) and answers the open-issue lookup with OPEN_ISSUE, so the find-or-comment behaviour is exercised, not its source text.
function runReportRed(step, openIssue) {
  const dir = mkTmpDir("census-red-");
  const log = path.join(dir, "gh.log");
  fs.writeFileSync(path.join(dir, "gh"),
    '#!/usr/bin/env bash\nprintf "%s\\x1f" "$@" >> "$GH_LOG"; printf "\\x1e" >> "$GH_LOG"\n' +
    'case " $* " in *" -X GET "*) printf "%s" "$OPEN_ISSUE";; *) printf "https://example.invalid/x\\n";; esac\n', { mode: 0o755 });
  const env = { PATH: `${dir}:${process.env.PATH}`, GH_LOG: log, OPEN_ISSUE: openIssue, GH_TOKEN: "t",
    REPO: "o/r", RUN_URL: "https://github.com/o/r/actions/runs/7", SHA: "0123456789abcdef", PLAN_RESULT: "success",
    CENSUS_RESULT: "failure" };
  const r = cp.spawnSync("bash", ["-c", step.run], { encoding: "utf8", env, timeout: 20000 });
  assert.equal(r.status, 0, r.stderr);
  const calls = fs.readFileSync(log, "utf8").split("\x1e").filter((l) => l !== "").map((l) => l.split("\x1f").filter(Boolean));
  fs.rmSync(dir, { recursive: true, force: true });
  return calls;
}
const argAfter = (call, flag, key) => {
  const v = call.find((a, i) => call[i - 1] === flag && a.startsWith(`${key}=`));
  return v === undefined ? undefined : v.slice(key.length + 1);
};

test("a red nightly gpu-census opens or comments on one tracking issue (#13546)", () => {
  const wf = parseYAML(gpuWorkflow);
  const job = wf.jobs["report-red"];
  assert.ok(job, "gpu-census.yml has no report-red job: a red nightly is silent again");
  assert.deepEqual(job.needs, ["plan", "census"]);
  // A red NIGHTLY only: always() so a failed census does not skip it, schedule so a person's own dispatch or push
  // request files nothing.
  assert.equal(job.if, "${{ always() && github.event_name == 'schedule' && " +
    "(needs.plan.result == 'failure' || needs.census.result == 'failure') }}");
  // Least privilege: issues only, on this job alone (the workflow stays contents: read).
  assert.deepEqual(job.permissions, { issues: "write" });
  assert.deepEqual(wf.permissions, { contents: "read" });
  const step = job.steps.find((s) => (s.name || "").endsWith("tracking issue"));
  assert.ok(step, "report-red has no tracking-issue step");
  assert.equal(step.env.GH_TOKEN, "${{ github.token }}");
  assert.equal(step.env.RUN_URL, "${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}");

  // No open tracking issue: one lookup, then one create with the fixed title, the run link and two area labels.
  const fresh = runReportRed(step, "");
  assert.equal(fresh.length, 2, JSON.stringify(fresh));
  assert.deepEqual(fresh[0].slice(0, 3), ["api", "-X", "GET"]);
  assert.equal(fresh[0][3], "repos/o/r/issues");
  assert.deepEqual(fresh[1].slice(0, 4), ["api", "-X", "POST", "repos/o/r/issues"]);
  assert.equal(argAfter(fresh[1], "-f", "title"), "GPU census: nightly red");
  assert.equal(argAfter(fresh[1], "-f", "body").split("\n")[0],
    "gpu-census-red: nightly https://github.com/o/r/actions/runs/7 on 01234567 (plan success, census failure).");
  assert.deepEqual(fresh[1].filter((a) => a.startsWith("labels[]=")), ["labels[]=area:render", "labels[]=area:ci"]);

  // An open one (#42): the red becomes a comment on it, and no second issue is filed.
  const again = runReportRed(step, "42");
  assert.equal(again.length, 2, JSON.stringify(again));
  assert.deepEqual(again[1].slice(0, 4), ["api", "-X", "POST", "repos/o/r/issues/42/comments"]);
  // Never deploy:red, on either path: that label pauses every draft PR's CI (ci.yml ci-freeze).
  assert.deepEqual([...fresh, ...again].flat().filter((a) => a.split("deploy:red").length > 1), []);
});

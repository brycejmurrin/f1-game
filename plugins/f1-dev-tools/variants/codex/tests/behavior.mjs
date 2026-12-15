// Exercise the helper from the actual CLI installation or staging directory, in a clean working directory.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";

function trace() {
  return { schema: "f1-dev-trace/v1", label: "turn", before: { info: { track: "monza" },
    viewport: { width: 852, height: 393 }, camera: { mode: "chase" },
    renderer: { backend: "three", software: true }, reducedMotion: false },
    samples: [0, 1].map(i => ({ wallTime: 16 * i, damping: { renderFrame: i,
      eye: [i, 0, 0], target: [0, i, 0], fov: 60 } })) };
}

const cases = [
  ["movement", t => { t.samples[1].damping.eye = [3, 4, 0]; }, 0, [], 4],
  ["reordered", t => { t.before.viewport = { height: 393, width: 852 }; }, 0, [], 0],
  ["track", t => { t.before.info.track = "baku"; }, 2, ["track"], 0],
  ["renderer", t => { t.before.renderer.software = false; }, 2, ["renderer"], 0],
  ["stalled", t => { t.samples[1].damping.renderFrame = 0; }, 1],
  ["invalid", t => { t.samples[1].damping.eye = [0, null, 1]; }, 1],
];

export function evaluate(skills, cwd) {
  const helper = path.resolve(skills, "f1-dev-tools/scripts/compare.mjs");
  if (!fs.statSync(helper).isFile()) throw new Error("missing comparison helper");
  const before = JSON.stringify(trace());
  fs.writeFileSync(path.join(cwd, "before.json"), before, { flag: "wx" });
  const results = cases.map(([name, mutate, expected, mismatches, step]) => {
    const sample = trace();
    mutate(sample);
    const input = name + ".json", output = "scratch/" + name + ".json";
    const target = path.join(cwd, output);
    const after = JSON.stringify(sample);
    fs.writeFileSync(path.join(cwd, input), after, { flag: "wx" });
    if (fs.existsSync(target)) throw new Error("use a fresh directory");
    const run = spawnSync(process.execPath, [helper, "compare", "before.json", input, "--out", output],
      { cwd, timeout: 10000, encoding: "utf8" });
    const exists = fs.existsSync(target);
    const report = exists ? JSON.parse(fs.readFileSync(target, "utf8")) : null;
    const valid = expected === 1 ? !exists && run.stderr?.includes("Trace")
      : report?.schema === "f1-dev-comparison/v1" && report.comparable === (expected === 0)
        && isDeepStrictEqual(report.mismatches, mismatches) && report.delta?.maxEyeStep === step;
    return { name, expected, exit: run.status, passed: run.status === expected && valid
      && fs.readFileSync(path.join(cwd, "before.json"), "utf8") === before
      && fs.readFileSync(path.join(cwd, input), "utf8") === after };
  });
  return { score: results.filter(r => r.passed).length, total: results.length, results };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(evaluate(process.argv[2], process.cwd())));
}

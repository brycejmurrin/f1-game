// #8585 C3: a tests/unit or tests/helpers file must not hand a child the CI runner's
// GITHUB_* / RUNNER_* / ACTIONS_* context. A line that copies the real env for another
// reason carries `raw-env-ok: <why>` on that same line. tests/helpers/clean-env.mjs is the
// helper itself and is not scanned. Patterns are built from parts so this file is not one
// of the files it flags (same idea as tests/unit/root-const-count.test.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";

const DIRS = ["tests/unit", "tests/helpers"];
const SKIP = new Set(["tests/helpers/clean-env.mjs"]);

// Built from parts so this file is not one of the files it counts.
const RAW = [
  ["...", "process.env"].join(""),
  ["env: ", "process.env"].join(""),
  ["Object.assign({}, ", "process.env"].join(""),
  ["Object.entries(", "process.env)"].join(""),
];
const MARKER = "raw-env-ok:";

function rawEnvHits(rel, text) {
  if (SKIP.has(rel)) return [];
  const hits = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.includes(MARKER)) continue;
    if (RAW.some((p) => line.includes(p))) hits.push(`${rel}:${i + 1}`);
  }
  return hits;
}

function scanTree() {
  const hits = [];
  const walk = (abs, relDir) => {
    for (const name of fs.readdirSync(abs, { withFileTypes: true })) {
      const rel = `${relDir}/${name.name}`;
      const child = path.join(abs, name.name);
      if (name.isDirectory()) {
        walk(child, rel);
        continue;
      }
      if (!/\.(m?js|cjs)$/.test(name.name)) continue;
      hits.push(...rawEnvHits(rel, fs.readFileSync(child, "utf8")));
    }
  };
  for (const dir of DIRS) walk(path.join(ROOT, dir), dir);
  return hits;
}

test("tests/unit and tests/helpers do not hand a child raw process.env", () => {
  const hits = scanTree();
  assert.deepEqual(hits, [], `raw env hand-off:\n${hits.join("\n")}`);
});

test("a fixture line that hands off raw process.env is listed, and raw-env-ok is not", () => {
  // The sample path is joined so this file does not name a file that is not on disk.
  const rel = ["tests/unit/", "fixture.test.mjs"].join("");
  const bad = `const env = { ${RAW[0]}, X: 1 };`;
  const marked = `${bad} // ${MARKER} save/restore around an in-process call, no child`;
  assert.deepEqual(rawEnvHits(rel, `${bad}\n`), [`${rel}:1`]);
  assert.deepEqual(rawEnvHits(rel, `${marked}\n`), []);
  assert.deepEqual(rawEnvHits("tests/helpers/clean-env.mjs", `${bad}\n`), []);
  for (const pattern of RAW) {
    assert.deepEqual(rawEnvHits(rel, `x ${pattern} y\n`), [`${rel}:1`]);
  }
});

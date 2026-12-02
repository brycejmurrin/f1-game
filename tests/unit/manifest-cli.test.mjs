// tools/manifest.cjs CLI (#8055 S4): --keys / --get <KEY> [--minus <KEY2>] [--bytes]; a require() stays silent.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const run = (...a) => spawnSync(process.execPath, ["tools/manifest.cjs", ...a], { cwd: ROOT, encoding: "utf8" });

test("--get CSS --bytes prints a number; --minus narrows it", () => {
  const all = run("--get", "CSS", "--bytes"), blocking = run("--get", "CSS", "--minus", "CSS_DEFERRED", "--bytes");
  assert.equal(all.status, 0, all.stdout + all.stderr);
  assert.equal(String(Number(all.stdout)), all.stdout.trim(), "one number");
  assert.ok(+all.stdout > 0 && +blocking.stdout > 0 && +blocking.stdout < +all.stdout, `${blocking.stdout} < ${all.stdout}`);
});

test("--keys lists every export with its kind; --get prints JSON; a bad key or flag is exit 2", () => {
  const m = createRequire(import.meta.url)("../../tools/manifest.cjs");
  const keys = run("--keys").stdout.trim().split("\n").map((l) => l.split(/\s+/)[0]);
  assert.deepEqual(keys, Object.keys(m));
  assert.deepEqual(JSON.parse(run("--get", "CSS").stdout), m.CSS);
  assert.equal(run("--get", "NOPE").status, 2);
  assert.equal(run("--gte", "CSS").status, 2);
  assert.equal(run("--help").status, 0);
});

test("require() of the manifest prints nothing (the CLI runs only as main)", () => {
  const r = spawnSync(process.execPath, ["-e", 'require("./tools/manifest.cjs")'], { cwd: ROOT, encoding: "utf8" });
  assert.equal(r.status, 0);
  assert.equal(r.stdout + r.stderr, "");
});

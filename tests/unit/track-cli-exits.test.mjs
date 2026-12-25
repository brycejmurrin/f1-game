// track CLIs exit non-zero on a wrong input (#11442): track-verts --diff names a circuit gone
// from the head (GONE <id>, exit 1); rotate-markings rejects an unknown id with exit 2 and
// requiring it writes nothing.
//
// Run: node --test tests/unit/track-cli-exits.test.mjs   (~1 s)
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { ROOT } from "../helpers/root.mjs";
import { gitIn } from "../helpers/git-fixture-env.mjs";

const require = createRequire(import.meta.url);
const row = { props: 1, road: 2, terrain: 3, suppressed: 0, invalid: 0, unsafe: 0, total: 9 };

test("track-verts diffDumps: a baseline id missing from the head is GONE and exits 1", () => {
  const { diffDumps } = require(path.join(ROOT, "tools/track/track-verts.cjs"));
  const r = diffDumps({ monza: row, removed_circuit: row }, { monza: { ...row } });
  assert.deepEqual(r.lines, ["GONE removed_circuit", "\n1/2 circuit(s) changed"]);
  assert.equal(r.moved, 1);
  assert.equal(r.code, 1);
});

test("track-verts diffDumps: identical dumps exit 0; NEW and DIFF still count", () => {
  const { diffDumps } = require(path.join(ROOT, "tools/track/track-verts.cjs"));
  assert.equal(diffDumps({ monza: row }, { monza: { ...row } }).code, 0);
  const r = diffDumps({ monza: row }, { monza: { ...row, road: 5 }, imola: row });
  assert.equal(r.moved, 2);
  assert.deepEqual(r.lines, ["DIFF monza         road 2->5", "NEW  imola", "\n2/2 circuit(s) changed"]);
});

test("rotate-markings: an unknown id exits 2 naming it", () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, "tools/track/rotate-markings.cjs"), "nosuch"],
    { cwd: ROOT, encoding: "utf8" });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.equal(r.stderr, "rotate-markings: unknown circuit id(s): nosuch (not in Tracks.LIST)\n");
  assert.equal(r.stdout, "", "nothing ran");
});

test("rotate-markings: warns for circuits with real sector lines, not for ones with thirds (#14785)", () => {
  const warned = (...ids) => {
    const r = spawnSync(process.execPath, [path.join(ROOT, "tools/track/rotate-markings.cjs"), "--check", ...ids],
      { cwd: ROOT, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const line = r.stdout.split("\n").find((l) => l.startsWith("WARNING:"));
    return line ? line.split("on: ")[1].split(".")[0].split(", ").sort() : [];
  };
  assert.deepEqual(warned("abudhabi"), ["abudhabi"]);
  assert.deepEqual(warned("bahrain"), []);
  assert.deepEqual(warned("abudhabi", "bahrain", "jeddah", "monaco", "qatar", "shanghai", "spa", "vegas"),
    ["abudhabi", "monaco", "qatar", "shanghai", "spa", "vegas"]);
});

test("rotate-markings: requiring the module runs nothing and writes nothing", () => {
  const git = gitIn(ROOT);
  const status = () => git("status", "--porcelain", "--", "js/circuits");
  const before = status();
  const probe = `const m = require(${JSON.stringify(path.join(ROOT, "tools/track/rotate-markings.cjs"))});
    if (typeof m.main !== "function" || typeof m.cli !== "function") process.exit(3);`;
  const r = spawnSync(process.execPath, ["-e", probe, "--", "--write"], { cwd: ROOT, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "", "a require prints nothing: main did not run");
  assert.equal(status(), before, "js/circuits unchanged");
});

// runMain (tools/gen/gen-lib.mjs): one main body for the generators — a returned number is the exit code,
// a throw prints its message and exits 2 (#7935 m4). emitAll: emit for several targets, one argv gate.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { emitAll, ensureFile, ROOT, runMain } from "../../tools/gen/gen-lib.mjs";

async function capture(fn) {
  const prev = process.exitCode, write = process.stderr.write;
  let err = "";
  process.exitCode = undefined;
  process.stderr.write = (s) => { err += s; return true; };
  try { await runMain(fn); return { code: process.exitCode, err }; }
  finally { process.stderr.write = write; process.exitCode = prev; }
}

test("runMain: a returned code (sync or async) becomes process.exitCode", async () => {
  assert.equal((await capture(() => 1)).code, 1);
  assert.equal((await capture(async () => 0)).code, 0);
  assert.equal((await capture(() => undefined)).code, undefined, "no return leaves the exit code alone");
});

test("runMain: a throw (sync or async) prints the message and exits 2", async () => {
  const sync = await capture(() => { throw new Error("boom"); });
  assert.deepEqual(sync, { code: 2, err: "boom\n" });
  const asyncThrow = await capture(async () => { throw new Error("late"); });
  assert.deepEqual(asyncThrow, { code: 2, err: "late\n" });
});

function quiet(fn) {
  const write = process.stdout.write, errWrite = process.stderr.write;
  let out = "";
  process.stdout.write = (t) => { out += t; return true; };
  process.stderr.write = (t) => { out += t; return true; };
  try { return { code: fn(), out }; } finally { process.stdout.write = write; process.stderr.write = errWrite; }
}

test("emitAll: writes each target, then --check reports clean; drift in one target is exit 1", () => {
  const d = path.join(ROOT, "artifacts", "tmp");
  fs.mkdirSync(d, { recursive: true });
  const root = fs.mkdtempSync(path.join(d, "emit-all-"));
  try {
    const files = { "a.txt": "A\n", "b.txt": "B\n" };
    let r = quiet(() => emitAll(files, [], { root }));
    assert.equal(r.code, 0);
    assert.equal(fs.readFileSync(path.join(root, "b.txt"), "utf8"), "B\n");
    r = quiet(() => emitAll(Object.entries(files), ["--check"], { root }));
    assert.equal(r.code, 0);
    fs.writeFileSync(path.join(root, "b.txt"), "old\n");
    r = quiet(() => emitAll(files, ["--check"], { root }));
    assert.equal(r.code, 1);
    assert.equal(fs.readFileSync(path.join(root, "b.txt"), "utf8"), "old\n", "--check writes nothing");
    assert.equal(quiet(() => emitAll(files, ["--chek"], { root })).code, 2, "an unknown flag is refused, not a write");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("ensureFile: a failed rename throws and leaves no .tmp beside the target (#11444 G5)", (t) => {
  // A directory target throws at readFileSync before any tmp exists, so the rename itself is made to fail
  // (as EXDEV / EPERM / EISDIR would); gen-lib calls the shared default `fs` object.
  const d = path.join(ROOT, "artifacts", "tmp");
  fs.mkdirSync(d, { recursive: true });
  const root = fs.mkdtempSync(path.join(d, "ensure-file-"));
  try {
    const target = path.join(root, "out.txt");
    fs.writeFileSync(target, "old\n");
    t.mock.method(fs, "renameSync", () => { throw Object.assign(new Error("EXDEV: rename refused"), { code: "EXDEV" }); });
    assert.throws(() => ensureFile(target, "new\n"), /EXDEV/);
    t.mock.restoreAll();
    assert.deepEqual(fs.readdirSync(root), ["out.txt"], "no .tmp left beside the target");
    assert.equal(fs.readFileSync(target, "utf8"), "old\n", "the target keeps its old bytes");
  } finally { t.mock.restoreAll(); fs.rmSync(root, { recursive: true, force: true }); }
});

// runMain (tools/gen/gen-lib.mjs): one main body for the generators — a returned number is the exit code,
// a throw prints its message and exits 2 (#7935 m4).
import assert from "node:assert/strict";
import test from "node:test";
import { runMain } from "../../tools/gen/gen-lib.mjs";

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

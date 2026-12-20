import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { readState, record } from "../../tools/agent/hunter-state.mjs";

const scout = { cycle: "one", owner: "codex:test", base: "a".repeat(40), phase: "scout", next: "audit" };
const verified = { ...scout, phase: "verified", finding: "missed status", proof: "replayed failure" };

test("restart resumes the same verified finding and rejects a stale or competing writer", () => {
  const dir = mkTmpDir("hunter-");
  assert.deepEqual(readState(dir), { revision: 0 });
  record(dir, 0, scout);
  assert.throws(() => record(dir, 0, scout), /stale/);
  const result = record(dir, 1, verified);
  fs.writeFileSync(path.join(dir, "incomplete.tmp"), "{");
  assert.deepEqual(readState(dir), result);
  for (const change of [{ finding: "another" }, { cycle: "two" }, { owner: "other" }, { base: "b".repeat(40) }])
    assert.throws(() => record(dir, 2, { ...verified, ...change }), /conflicting/);
});

test("one fix follows scout, verification, implementation, review and a single PR", () => {
  const dir = mkTmpDir("hunter-");
  record(dir, 0, scout);
  assert.throws(() => record(dir, 1, { ...verified, phase: "working" }), /conflicting/);
  record(dir, 1, verified);
  record(dir, 2, { ...verified, phase: "working" });
  record(dir, 3, { ...verified, phase: "review" });
  const draft = { ...verified, phase: "draft", head: "b".repeat(40), pr: 12 };
  record(dir, 4, draft);
  assert.throws(() => record(dir, 5, { ...draft, pr: 13 }), /conflicting/);
  record(dir, 5, { ...draft, phase: "done" });
  assert.throws(() => record(dir, 6, scout), /already/);
  assert.equal(record(dir, 6, { ...scout, cycle: "two" }).revision, 7);
});

test("bad evidence and damaged receipts fail closed", () => {
  const dir = mkTmpDir("hunter-");
  for (const change of [{ base: "abcdef1" }, { phase: "verified" }, { next: "" }, { unknown: true }])
    assert.throws(() => record(dir, 0, { ...scout, ...change }), /invalid/);
  fs.writeFileSync(path.join(dir, "1.json"), "{");
  assert.throws(() => readState(dir), SyntaxError);
  assert.throws(() => record(dir, 0, scout), SyntaxError);
});

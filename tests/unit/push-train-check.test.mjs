// push-train-check.test.mjs — #16660 m2: push.mjs refuses a branch that is a car of an open merge train before any
// `git push` (train #16284 closed after 34 minutes, by a push to its car #16240), and refuses when it cannot tell.
import { test } from "node:test";
import assert from "node:assert/strict";
import { main } from "../../tools/ci/push.mjs";
import { ABOARD_EXIT } from "../../tools/ci/sync-pr.mjs";
import { renderManifest } from "../../tools/ci/merge-train.mjs";

const CAR = { number: 16240, state: "open", head: { ref: "claude/car" }, body: "" };
const TRAIN = { number: 16284, state: "open", head: { ref: "train/x" },
  body: renderManifest({ base: "a".repeat(40), cars: [{ pr: 16240, head: "b".repeat(40), ref: "claude/car" }] }) };

/** push.mjs main() on `branch` with a fake git and `reply` as the open-pulls read (an Error is thrown); the train check is the real one. */
async function push(branch, reply, argv = []) {
  const calls = [], lines = [], reads = [];
  const real = [console.log, console.error];
  console.log = console.error = (l) => lines.push(l);
  try {
    const code = await main(argv, {
      run: (args) => { calls.push(args); return { status: 0, output: args.includes("--abbrev-ref") ? branch : "abc1234" }; },
      request: (p) => { reads.push(p); if (reply instanceof Error) throw reply; return reply; },
    });
    return { code, lines, reads: reads.length, pushes: calls.filter((a) => a[0] === "push") };
  } finally { [console.log, console.error] = real; }
}

test("a car of an open train is refused before any git push, with sync-pr's message and exit code", async () => {
  const r = await push("claude/car", { json: [CAR, TRAIN] });
  assert.deepEqual(r, { code: ABOARD_EXIT, reads: 1, pushes: [], lines: [
    `REFUSED: ABOARD #16240 train #16284: wait for it to merge or close (exit ${ABOARD_EXIT}; orchestrator only: --override-train)`,
    "= push refused: claude/car was not pushed (push.mjs takes no --override-train)"] });
});

test("a branch not aboard is pushed once; so is the car once no train is open", async () => {
  for (const [branch, json] of [["claude/other", [CAR, TRAIN]], ["claude/car", [CAR]]]) {
    const r = await push(branch, { json });
    assert.deepEqual([r.code, r.reads, r.pushes], [0, 1, [["push", "-u", "origin", branch]]], r.lines.join("\n"));
  }
});

test("an unreadable train list refuses as sync-pr does (exit 3); a dry run never reads it", async () => {
  const r = await push("claude/other", { error: "HTTP 502" });
  assert.deepEqual([r.code, r.pushes], [3, []]);
  assert.equal(r.lines[0], "REFUSED: open pulls unreadable: HTTP 502; cannot tell whether claude/other rides an open train — re-run (exit 3)");
  const threw = await push("claude/other", new Error("no transport\nstack"));
  assert.deepEqual([threw.code, threw.pushes, threw.lines[0]], [3, [], "REFUSED: the open-train check could not run: no transport (exit 3)"]);
  const dry = await push("claude/car", { json: [CAR, TRAIN] }, ["--dry-run"]);
  assert.deepEqual([dry.code, dry.reads, dry.pushes], [0, 0, []]);
});

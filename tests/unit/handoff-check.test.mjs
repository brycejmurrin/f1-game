import { test } from "node:test";
import assert from "node:assert/strict";
import { handoffFences, fenceHead, handoffRows } from "../../tools/ci/handoff-check.mjs";

const F = "```";
const body = (head) => `## Plan\n<!-- ${F}handoff\nhead: 0000000\n${F} -->\n${F}handoff\nhead: ${head}\nnext: x\n${F}\n`;

test("fences inside HTML comments do not count", () => {
  assert.equal(handoffFences(body("abcdef1")), 1);
  assert.equal(handoffFences(body("abcdef1") + `${F}handoff\nhead: 1\n${F}`), 2);
  assert.equal(fenceHead(body("ABCDEF1234")), "abcdef1234");
  assert.equal(fenceHead(`${F}handoff\nhead: <sha>\n${F}`), null);
});

test("handoffRows: pushed, one fence, fresh head", () => {
  const local = "abcdef1234567890";
  const ok = handoffRows({ local, remote: local, branch: "b", body: body("abcdef1"), pr: "5" });
  assert.deepEqual(ok.map((r) => r.ok), [true, true, true]);
  const bad = handoffRows({ local, remote: "ffff", branch: "b", body: body("1234567"), pr: "5" });
  assert.deepEqual(bad.map((r) => r.ok), [false, true, false]);
  assert.deepEqual(handoffRows({ local, remote: null, branch: "b", body: "", pr: null }).map((r) => r.row), ["pushed", "pr"]);
});

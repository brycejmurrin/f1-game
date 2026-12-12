// js-debugger-packet.test.mjs — the debugger evidence packet (tools/mcp/js-debugger-packet.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPacket, summariseBreak, pageIdentity, packetName, clip, DIFF_LIMIT } from "../../tools/mcp/js-debugger-packet.mjs";

const REPLY = { structuredContent: { paused: true, token: "p1", reason: "other", cause: "breakpoint", hitBreakpoints: ["bp1"],
  stack: ["updateCar http://127.0.0.1:3456/a.js:4932:3", "tick http://127.0.0.1:3456/a.js:100:1"],
  locals: [{ frame: 0, vars: { c: "Object", dt: 0.016 } }] } };

test("a debugger_break reply keeps cause, token, stack and locals", () => {
  const b = summariseBreak(REPLY);
  assert.equal(b.cause, "breakpoint");
  assert.equal(b.token, "p1");
  assert.equal(b.stack.length, 2);
  assert.deepEqual(b.locals[0].vars, { c: "Object", dt: 0.016 });
  assert.equal(summariseBreak(null), null);
});

test("page identity keeps only info() identity fields", () => {
  assert.deepEqual(pageIdentity({ state: "race", track: "monza", sectors: [1, 2], url: "u" }), { url: "u", state: "race", track: "monza" });
});

test("the packet records the source state and refuses a bad label or kind", () => {
  const git = { sha: "a".repeat(40), branch: "b", status: " M a.js\n?? x\n", diff: "d".repeat(DIFF_LIMIT + 10) };
  const p = buildPacket({ label: "speed-gate", kind: "software-browser", trigger: "t", breakReply: REPLY, page: { state: "race" }, git, at: "2026-12-12T01:02:03.004Z" });
  assert.equal(p.source.dirty, 2);
  assert.ok(p.source.diff.length < DIFF_LIMIT + 100 && p.source.diff.includes("[clipped 10 chars]"));
  assert.equal(p.break.cause, "breakpoint");
  assert.throws(() => buildPacket({ label: "Bad Label", kind: "vm", git }));
  assert.throws(() => buildPacket({ label: "ok", kind: "device", git }));
  assert.equal(packetName("2026-12-12T01:02:03.004Z", "x"), "2026-12-12T01-02-03-004Z-x.json");
  assert.equal(clip("abc", 5), "abc");
});

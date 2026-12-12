import { test } from "node:test";
import assert from "node:assert/strict";
import { subset } from "../../tools/check/route-subset.mjs";

const PHONE = { skills: {
  a: { fire: ["x"], near: [{ q: "q", expect: "b" }] },
  b: { fire: ["y"], near: [{ q: "q", expect: "c" }] },
  c: { fire: ["z"], near: [{ q: "q", expect: "a" }] },
  d: { fire: ["w"], near: [{ q: "q", expect: "c" }] },
} };

test("subset takes the named rows, their near targets and rows whose near expects them", () => {
  const r = subset(PHONE, ["a"]);
  assert.deepEqual(r.picked, ["a", "b", "c"]);
  assert.deepEqual(r.unknown, []);
  assert.deepEqual(Object.keys(r.prompts.skills), ["a", "b", "c"]);
});

test("subset reports an unknown skill", () => {
  assert.deepEqual(subset(PHONE, ["nope"]).unknown, ["nope"]);
});

// GLXTexLedger (js/render/glx/texledger.js, #9726 m2) on its own: create(ctxGone) gives
// { note, forget, get, census }; mipBytes is the exact chain. glx-texledger.test.mjs pins
// the same bookkeeping through the real glx.js; this one reaches what that route cannot:
// get() (refillTexture's read), note()'s guard on a missing or zero-size texture, and
// ctxGone being read at census time, not at create.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const FILE = "js/render/glx/texledger.js";
const ctx = vm.createContext({});
vm.runInContext(`${fs.readFileSync(path.join(ROOT, FILE), "utf8")}\nthis.L = GLXTexLedger;`, ctx, { filename: absSrc(FILE) });
const L = ctx.L;

test("the surface is frozen: create and mipBytes", () => {
  assert.deepEqual(Object.keys(L).sort(), ["create", "mipBytes"]);
  assert.ok(Object.isFrozen(L));
  assert.equal(L.mipBytes(4, 2, 1, 4), 44);
  assert.equal(L.mipBytes(1, 1, 3, 4), 12);
  assert.equal(L.mipBytes(4, 4, 2, 1), 42);
});

test("note returns the texture, records it for get, and skips a missing or empty one", () => {
  const led = L.create(() => false);
  const t = {};
  assert.equal(led.note(t, "content2D", 4, 2, 1), t);
  assert.deepEqual(JSON.parse(JSON.stringify(led.get(t))), { kind: "content2D", w: 4, h: 2, layers: 1, bytes: 44 });
  const z = {};
  assert.equal(led.note(z, "content2D", 0, 2, 1), z);
  assert.equal(led.note(z, "content2D", undefined, 2, 1), z);
  assert.equal(led.get(z), undefined);
  assert.equal(led.note(null, "content2D", 4, 4, 1), null);
  assert.equal(led.census().count, 1);
  led.forget(t); led.forget(null);
  assert.equal(led.get(t), undefined);
  assert.equal(led.census().count, 0);
});

test("ctxGone is read at census time; two ledgers do not share records", () => {
  let lost = false;
  const a = L.create(() => lost), b = L.create(() => false);
  a.note({}, "materialArray", 2, 2, 4);
  assert.equal(a.census().bytes, (4 + 1) * 4 * 4);
  assert.equal(b.census().count, 0);
  lost = true;
  const c = a.census();
  assert.equal(c.contextLost, true);
  assert.equal(c.bytes, 0);
  lost = false;
  assert.equal(a.census().count, 1, "the ledger survives a census taken while lost");
});

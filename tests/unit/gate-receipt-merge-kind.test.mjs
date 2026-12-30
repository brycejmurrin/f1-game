// gate-receipt merge kind: no tool can WRITE a `merge` receipt any more (review M2, 2026-10-27: `node -e` calling
// writeReceipt(…, "merge", {ok:true}) passed the hooks' merge door over the `hold` veto). Scratch dirs only; no network; < 0.5 s.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { WRITABLE_KINDS, writeReceipt, readReceipt, receiptPath } from "../../tools/lib/gate-receipt.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

const HEAD = "c".repeat(40);

test("writeReceipt refuses the merge kind and writes nothing; ready still writes", () => {
  const dir = mkTmpDir("rcpt-merge-kind-");
  try {
    assert.deepEqual([...WRITABLE_KINDS], ["ready"]);
    assert.throws(() => writeReceipt(dir, "merge", { pr: 7, head: HEAD, ok: true }, { main: null }), (e) => e.message.startsWith("no tool writes a merge receipt"));
    assert.equal(fs.existsSync(receiptPath(dir, "merge", 7)), false);
    assert.throws(() => writeReceipt(dir, "bogus", { pr: 7, ok: true }, { main: null }), (e) => e.message === "unknown receipt kind bogus");
    writeReceipt(dir, "ready", { pr: 7, head: HEAD, ok: true }, { main: null });
    const rc = readReceipt(dir, "ready", 7);
    assert.deepEqual([rc.kind, Object.keys(rc)], ["ready", ["kind", "pr", "head", "ok", "at"]], "no field without a reader (#15568)");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

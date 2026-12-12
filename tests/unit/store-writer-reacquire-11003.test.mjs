/* #11003 G296 — career writer re-acquire restore-before-notify contract.
 * Run: node --test tests/unit/store-writer-reacquire-11003.test.mjs */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ROOT } from "../helpers/root.mjs";

const SRC = readFileSync(`${ROOT}/js/core/store.js`, "utf8");

test("#11003 G296: visible retry resets restore before writerAdopt notifies", () => {
  const marker = "before writerAdopt notifies — the UI must not re-enable until restore starts.";
  const i = SRC.indexOf(marker);
  assert.ok(i > 0, "re-acquire comment must stay as the contract anchor");
  const slice = SRC.slice(i, i + 320);
  const resetAt = slice.indexOf("_restoreDone = mirror.settled = false");
  const restoreAt = slice.indexOf("mirror.ready = mirrorRestore()");
  const adoptAt = slice.indexOf('writerAdopt("owned")');
  assert.ok(resetAt >= 0 && restoreAt > resetAt && adoptAt > restoreAt,
    "career writer re-acquire must arm mirrorRestore before writerAdopt notifies");
});
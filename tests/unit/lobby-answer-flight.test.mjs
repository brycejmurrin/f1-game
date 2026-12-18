/* A refused answer's blacklisting (wrong_offer stays seen and silent).
 * The answer-in-flight lock itself is pinned by BEHAVIOUR in
 * net-lobby-lifecycle.test.mjs ("a second joiner's answer while acceptAnswer
 * is in flight…", #13170 m1): two joiners through the real onJoiner with a
 * gated acceptAnswer. The source scan that stood here also matched a comment.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "js/net/lobby.js"), "utf8");
const at = src.indexOf("let answerInFlight = false");
const fn = src.slice(at, src.indexOf("stopCodeWait();", at));

// L8-a: guest 2's repost of an answer to an OLDER offer (dropped while guest 1's
// answer was in flight, re-posted after the reopen minted offer B) is refused by
// the handshake as wrong_offer. It can never become valid, so it stays SEEN and
// is not said — like guest 1's own reposts — instead of closing the room.
test("a wrong_offer answer stays blacklisted and silent", () => {
  const refused = fn.slice(fn.indexOf("if (!acc.ok) {"));
  assert.match(refused, /if \(acc\.error !== "wrong_offer"\) answersSeen\.delete\(answer\);/);
  assert.match(refused, /acc\.error !== "already_answered" && acc\.error !== "wrong_offer"\) say\(/);
  assert.ok(refused.indexOf("return;") < refused.indexOf("codeReopen = code;") || refused.indexOf("codeReopen = code;") < 0,
    "a refused answer returns before the room is closed for it");
});

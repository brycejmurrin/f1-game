/* tolerance-diff-retry.test.mjs — tools/check/tolerance-diff.mjs gitDiff (#8469): on CI's partial clone a transient
 * promisor fetch failure retries (2 s, then 5 s; 3 attempts in all); any other git failure fails at once. Injected
 * exec/sleep, pure node, no network, no real waits. */
import test from "node:test";
import assert from "node:assert/strict";
import { TRANSIENT_FETCH, RETRY_DELAYS_MS, isTransientFetch, withFetchRetry, gitDiff }
  from "../../tools/check/tolerance-diff.mjs";

const gitErr = (stderr) => Object.assign(new Error(`Command failed: git diff\n${stderr}`), { stderr });
// The two CI reds the issue cites (runs 47196375924, 47196619933).
const PROMISOR = "fatal: unable to access 'https://github.com/x/y/': Connection reset by peer\n"
  + "fatal: could not fetch 1a2b3c from promisor remote";

test("the classifier: each transient-fetch signature retries, anything else fails fast", () => {
  for (const s of [PROMISOR, "error: RPC failed; curl 56 GnuTLS recv error", "fatal: early EOF",
    "fatal: unable to access 'https://github.com/': Could not resolve host: github.com",
    "fatal: could not fetch abc from promisor remote", "Connection reset by peer"]) {
    assert.ok(isTransientFetch(gitErr(s)), s);
    assert.ok(TRANSIENT_FETCH.test(s), s);
  }
  for (const s of ["fatal: bad revision 'origin/nope'", "fatal: ambiguous argument 'x': unknown revision",
    "fatal: Not a valid object name", "fatal: not a git repository", ""]) {
    assert.equal(isTransientFetch(gitErr(s)), false, s);
  }
});

test("the retry cap: two retries at 2 s then 5 s, three attempts, then the last error propagates", () => {
  assert.deepEqual([...RETRY_DELAYS_MS], [2000, 5000]);
  const slept = [], logs = [];
  let calls = 0;
  assert.throws(() => withFetchRetry(() => { calls++; throw gitErr(PROMISOR); },
    { sleep: (ms) => slept.push(ms), log: (m) => logs.push(m) }), /promisor remote/);
  assert.equal(calls, 3);
  assert.deepEqual(slept, [2000, 5000]);
  assert.equal(logs.length, 2);
  assert.deepEqual(logs.map((l) => l.split(" in ")[0]),
    ["tolerance-diff: transient fetch failure, retry 1/2", "tolerance-diff: transient fetch failure, retry 2/2"]);
});

test("a transient failure that clears returns the output; a non-transient one throws on the first attempt", () => {
  let calls = 0;
  const out = withFetchRetry(() => { if (++calls < 3) throw gitErr("fatal: early EOF"); return "ok"; },
    { sleep: () => {}, log: () => {} });
  assert.equal(out, "ok");
  assert.equal(calls, 3);
  calls = 0;
  const slept = [];
  assert.throws(() => withFetchRetry(() => { calls++; throw gitErr("fatal: bad revision 'x'"); },
    { sleep: (ms) => slept.push(ms), log: () => {} }), /bad revision/);
  assert.equal(calls, 1);
  assert.deepEqual(slept, []);
});

test("gitDiff retries both merge-base and diff; a non-transient merge-base failure still diffs the ref directly", () => {
  const quiet = { sleep: () => {}, log: () => {} };
  const seen = [];
  let mbFails = 1, diffFails = 2;
  const text = gitDiff("origin/base", { ...quiet, exec: (a) => {
    seen.push(a[0]);
    if (a[0] === "merge-base") { if (mbFails-- > 0) throw gitErr(PROMISOR); return "abc123\n"; }
    if (diffFails-- > 0) throw gitErr("error: RPC failed"); return `diff from ${a[3]}`;
  } });
  assert.equal(text, "diff from abc123");
  assert.deepEqual(seen, ["merge-base", "merge-base", "diff", "diff", "diff"]);

  const direct = gitDiff("unrelated", { ...quiet, exec: (a) => {
    if (a[0] === "merge-base") throw gitErr("fatal: no merge base");
    return `diff from ${a[3]}`;
  } });
  assert.equal(direct, "diff from unrelated");

  // a merge-base still failing on the network after the cap gives up rather than diffing base..HEAD wholesale
  let diffs = 0;
  assert.throws(() => gitDiff("origin/base", { ...quiet, exec: (a) => {
    if (a[0] === "merge-base") throw gitErr(PROMISOR);
    diffs++; return "";
  } }), /promisor remote/);
  assert.equal(diffs, 0);
});

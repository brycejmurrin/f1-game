// sync-step.mjs (#9552 m2): the sync worker's adopt / hand-back bookkeeping on a fixture PR body and comment list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { main, adoptPlan, leaseLine } from "../../tools/ci/sync-step.mjs";
import { applyOp } from "../../tools/ci/gh-body.mjs";
import { handoffLease } from "../../tools/ci/lib/lease.mjs";
import { ADOPT_RE } from "../../tools/ci/lib/gh-rows.mjs";

const ME = "cloud:session_SyncWorker01";
const HEAD = "abcdef1234567890abcdef1234567890abcdef12";
const BODY = "## Goal\nx\n\n```handoff\nhead: abcdef1\nowner: landing cloud:session_Owner0001 until 2026-12-08T20:00:00Z\nnext: land\n```\n";
const NOW = Date.parse("2026-12-08T23:00:00Z");
const adopt = (who, at) => ({ body: `adopts PR #9336 — ${who} head abcdef1\n\n---\nfooter`, created_at: at });

/** A fixture PR: GET pulls/<n> and its comments, POST a comment (appended, so a re-run sees it), the body via gh-body's applyOp. */
function fixture({ comments = [], verdict = "conflict" } = {}) {
  const st = { comments: [...comments], body: BODY, posts: 0, out: [] };
  const request = (p, o = {}) => {
    if (p === "pulls/9336") return { json: { head: { sha: HEAD, ref: "claude/x" }, body: st.body } };
    if (p.startsWith("issues/9336/comments") && o.method === "POST") { st.posts++; st.comments.push({ body: o.body.body, created_at: "2026-12-08T23:00:00Z" }); return { json: {} }; }
    if (p.startsWith("issues/9336/comments")) return { json: /page=1\b/.test(p) ? st.comments : [] };
    return { error: `unexpected ${p}` };
  };
  const setOwner = (_n, line) => { const r = applyOp(st.body, "set", line); if (r.error) return 1; st.body = r.body; return 0; };
  const run = (argv) => main(argv, { request, setOwner, log: (l) => st.out.push(l), env: {}, now: () => NOW,
    check: () => ({ head: HEAD, branch: "claude/x", verdict }) });
  return { st, run };
}

test("adopt: posts the ADOPT_RE-shaped line once, writes the lease, and is idempotent on a re-run", () => {
  const { st, run } = fixture({ comments: [adopt("cloud:session_Owner0001", "2026-12-08T18:00:00Z")] });
  assert.equal(run(["--pr", "9336", "--adopt", "--owner", ME]), 0, st.out.join("\n"));
  assert.equal(st.posts, 1);
  const m = ADOPT_RE.exec(st.comments.at(-1).body);
  assert.deepEqual([m[1], m[2]], ["9336", ME]);
  assert.deepEqual(handoffLease(st.body), { owner: ME, until: "2026-12-09T03:00:00Z" });
  assert.equal(st.out.at(-1), "= sync-step adopted #9336 — needs-sync conflict on abcdef1: run node tools/ci/sync-pr.mjs claude/x (background)");
  assert.equal(run(["--pr", "9336", "--adopt", "--owner", ME]), 0);
  assert.equal(st.posts, 1, "a re-run does not post a second adoption");
});

test("adopt: a newer adoption by another session → HANDBACK #<n> adopted, nothing written", () => {
  const { st, run } = fixture({ comments: [adopt(ME, "2026-12-08T21:00:00Z"), adopt("cloud:session_Other0002", "2026-12-08T22:00:00Z")] });
  assert.equal(run(["--pr", "9336", "--adopt", "--owner", ME]), 4);
  assert.equal(st.out.at(-1).split("   ")[0], "HANDBACK #9336 adopted");
  assert.equal(st.posts, 0);
  assert.equal(st.body, BODY);
});

test("adopt: needs-sync `no` (or tip-red) → owner: landing restored and UNOWNED printed, exit 1", () => {
  for (const verdict of ["no", "tip-red"]) {
    const { st, run } = fixture({ verdict });
    assert.equal(run(["--pr", "9336", "--adopt", "--owner", ME]), 1, verdict);
    assert.deepEqual(handoffLease(st.body), { owner: `landing ${ME}`, until: "2026-12-09T03:00:00Z" }, verdict);
    assert.equal(st.out.at(-1).split("   ")[0], "UNOWNED #9336 abcdef1", verdict);
  }
});

test("handback: restores owner: landing and prints the UNOWNED line; usage and owner refusals", () => {
  const { st, run } = fixture();
  assert.equal(run(["--pr", "9336", "--handback", "--owner", ME]), 0);
  assert.equal(handoffLease(st.body).owner, `landing ${ME}`);
  assert.equal(st.out.at(-1), "UNOWNED #9336 abcdef1");
  assert.equal(run(["--pr", "9336", "--owner", ME]), 2, "one of --adopt / --handback");
  assert.equal(run(["--pr", "x", "--adopt", "--owner", ME]), 2);
  assert.equal(run(["--pr", "9336", "--adopt"]), 2, "no owner off a cloud session");
  assert.equal(run(["--help"]), 0);
  assert.equal(st.out.at(-1).slice(0, 6), "usage:");
});

test("adoptPlan and leaseLine are pure", () => {
  assert.equal(adoptPlan([], 9336, ME), "post");
  assert.equal(adoptPlan([adopt(ME.replace("cloud:", "claude-code:"), "2026-12-08T21:00:00Z")], 9336, ME), "skip", "any Claude host spelling of the same session");
  assert.equal(adoptPlan([adopt(ME, "2026-12-08T21:00:00Z"), { body: "releases PR #9336", created_at: "2026-12-08T21:30:00Z" }], 9336, ME), "post");
  assert.equal(leaseLine(ME, NOW, true), `owner: landing ${ME} until 2026-12-09T03:00:00Z`);
});

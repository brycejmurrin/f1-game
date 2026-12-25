// pr-line.mjs — one line per PR in any state (bash-mining 2026-12-08 row 1). Pure over stubbed REST reads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { prNumbers, positionals, prRow, line, main, watchEntries, sentinelBlock, parseSentinelBlock, newestSentinel, watchState, fetchSentinel, readerAccount } from "../../tools/ci/pr-line.mjs";

const SHA = "659de914".padEnd(40, "0");
const pull = (o = {}) => ({ number: 9444, state: "open", draft: false, merged_at: null, mergeable_state: "blocked", title: "docs: note",
  head: { sha: SHA, ref: "claude/x" }, labels: [{ name: "land" }, { name: "lane:claude" }], changed_files: 1, ...o });
const stub = (map) => (p) => (p in map ? { json: map[p] } : { error: "HTTP 404" });
const run = (argv, map, opts = {}) => { const out = []; const code = main(argv, { log: (l) => out.push(l), request: stub(map), env: {}, ...opts }); return { code, out }; };
const BLOCK = "```sentinel\nsession: session_01Sent\nat: 2026-12-11T07:00Z\nwatch: #9428@11112222 #9444@659de914\n```";
const board = (bodies, login = "brycejmurrin") => ({ "issues/1780": { comments: 101 },
  "issues/1780/comments?per_page=100&page=2": [{ id: 9, body: bodies[0], user: { login } }],
  "issues/1780/comments?per_page=100&page=1": (bodies[1] ? [{ id: 1, body: bodies[1], user: { login } }] : []) });

test("prNumbers takes spaces, commas and a leading #, keeps order, drops repeats, refuses a non-number", () => {
  assert.deepEqual(prNumbers(["9444,9428", "#9399", "9444"]), [9444, 9428, 9399]);
  assert.equal(prNumbers(["9444", "claude/x"]), null);
  assert.deepEqual(prNumbers([]), []);
});

test("prRow carries the fields sessions hand-wrote jq for, in every state", () => {
  assert.deepEqual(prRow(pull()), { number: 9444, head: "659de914", sha: SHA, ref: "claude/x", state: "ready", draft: false, merged: false,
    mergedAt: null, mergeCommit: null, mergeable: "blocked", labels: ["land", "lane:claude"], title: "docs: note" });
  assert.equal(prRow(pull({ draft: true })).state, "draft");
  assert.equal(prRow(pull({ state: "closed" })).state, "closed");
  const m = prRow(pull({ state: "closed", merged_at: "2026-12-08T18:36:37Z", merge_commit_sha: "fcafa568aa" }));
  assert.deepEqual([m.state, m.merged, m.mergedAt, m.mergeCommit], ["merged", true, "2026-12-08T18:36:37Z", "fcafa568aa"]);
});

test("line is ci-watch's PR line, with the merge time and commit before the title on a merged PR", () => {
  assert.equal(line(pull()), "PR #9444 head=659de914 ready mergeable=blocked labels=land,lane:claude — docs: note");
  assert.equal(line(pull({ state: "closed", merged_at: "2026-12-08T18:36:37Z", merge_commit_sha: "fcafa568aabb" })),
    "PR #9444 head=659de914 merged mergeable=blocked labels=land,lane:claude merged=2026-12-08T18:36:37Z as fcafa568 — docs: note");
});

test("main prints one line per PR, lists files with --files, and exits 3 when one PR is unreadable", () => {
  const map = { "pulls/9444": pull(), "pulls/9428": pull({ number: 9428, state: "closed", merged_at: "2026-12-08T18:36:37Z" }),
    "pulls/9444/files?per_page=100": [{ filename: "docs/AGENT-SURFACE.md", status: "added", additions: 129, deletions: 0 }, { filename: "tools/ci/pr-line.mjs", status: "modified", additions: 2, deletions: 1 }] };
  const a = run(["9444,9428"], map);
  assert.equal(a.code, 0);
  assert.equal(a.out.length, 3);
  assert.equal(a.out[0], "PR #9444 head=659de914 ready mergeable=blocked labels=land,lane:claude watched=? — docs: note");
  assert.equal(a.out[2], "watched=? — #1780: HTTP 404");
  assert.equal(a.out[1], "PR #9428 head=659de914 merged mergeable=blocked labels=land,lane:claude merged=2026-12-08T18:36:37Z — docs: note");
  const f = run(["9444", "--files"], map);
  assert.deepEqual(f.out.slice(1, 3), ["  +129 -0 docs/AGENT-SURFACE.md (added)", "  +2 -1 tools/ci/pr-line.mjs"]);
  const bad = run(["9444", "1"], map);
  assert.equal(bad.code, 3);
  assert.equal(bad.out[1], "PR #1 unreadable — PR #1 lookup: HTTP 404");
  const j = JSON.parse(run(["9444", "--files", "--json"], map).out.join("\n"));
  assert.deepEqual(Object.keys(j), ["prs", "sentinel", "errors"]);
  assert.equal(j.sentinel, null);
  assert.equal(j.prs[0].files.length, 2);
});

test("main refuses no number, a non-number and an unknown flag with exit 2", () => {
  assert.equal(run([], {}).code, 2);
  assert.equal(run(["claude/x"], {}).code, 2);
  assert.equal(run(["9444", "--file"], {}).code, 2);
  assert.equal(run(["--help"], {}).code, 0);
});

test("the sentinel's watch file round-trips through the posted block", () => {
  const e = watchEntries("#9444 659de914aa\n9428 11112222\nnoise\n#9444 659de914\n#10001\n");
  assert.deepEqual(e, [[9428, "11112222"], [9444, "659de914"], [10001, "?"]]);
  const b = sentinelBlock(e, { session: "session_01Sent", at: "2026-12-11T07:00Z" });
  assert.equal(b, "```sentinel\nsession: session_01Sent\nat: 2026-12-11T07:00Z\nwatch: #9428@11112222 #9444@659de914 #10001@?\n```");
  const p = parseSentinelBlock(`notes\n${b}\ntrailer`);
  assert.deepEqual([p.session, p.at, [...p.watch]], ["session_01Sent", "2026-12-11T07:00Z", [[9428, "11112222"], [9444, "659de914"], [10001, "?"]]]);
  assert.equal(sentinelBlock([], { session: "s", at: "t" }).split("\n")[3], "watch: none");
  assert.equal(parseSentinelBlock(sentinelBlock([], { session: "s", at: "t" })).watch.size, 0);
  assert.equal(parseSentinelBlock("```orchestrator\nwatch: #1\n```"), null);
  assert.equal(parseSentinelBlock("```sentinel\nsession: s\n```"), null);
});

test("newestSentinel takes the last block by a Board login; fetchSentinel reads the last page, then one before it", () => {
  const old = "```sentinel\nwatch: #1@aaaaaaaa\n```";
  assert.deepEqual([...newestSentinel([{ body: old, user: { login: "brycejmurrin" } }, { body: BLOCK, user: { login: "brycejmurrin" } }, { body: "chat" }]).watch.keys()], [9428, 9444]);
  assert.equal(newestSentinel([{ body: BLOCK, user: { login: "someone-else" } }]), null);
  assert.equal(newestSentinel([{ body: BLOCK, user: null }]), null, "a null user is skipped (#13120 m2)");
  assert.equal(newestSentinel([{ body: BLOCK }]), null, "a missing user is skipped");
  assert.equal(fetchSentinel(stub(board([BLOCK]))).sentinel.watch.get(9444), "659de914");
  assert.equal(fetchSentinel(stub(board(["chat", old]))).sentinel.watch.get(1), "aaaaaaaa");
  assert.equal(fetchSentinel(stub(board(["chat"]))).error, "no ```sentinel block in the newest 200 comments of #1780");
  assert.equal(fetchSentinel(stub({})).error, "#1780: HTTP 404");
});

test("pr-line prints watched=sentinel@<sha8> for a watched PR and watched=NONE for an unwatched one (#10886)", () => {
  const map = { ...board([BLOCK]), "pulls/9444": pull(), "pulls/9500": pull({ number: 9500 }),
    "pulls/9428": pull({ number: 9428, state: "closed", merged_at: "2026-12-08T18:36:37Z" }) };
  const a = run(["9444", "9500", "9428"], map);
  assert.equal(a.code, 0);
  assert.deepEqual(a.out, [
    "PR #9444 head=659de914 ready mergeable=blocked labels=land,lane:claude watched=sentinel@659de914 — docs: note",
    "PR #9500 head=659de914 ready mergeable=blocked labels=land,lane:claude watched=NONE — docs: note",
    "PR #9428 head=659de914 merged mergeable=blocked labels=land,lane:claude merged=2026-12-08T18:36:37Z — docs: note",
    "sentinel session_01Sent at 2026-12-11T07:00Z (#1780): 2 watched"]);
  const j = JSON.parse(run(["9444,9500", "--json"], map).out.join("\n"));
  assert.deepEqual(j.prs.map((p) => p.watched), ["sentinel@659de914", "NONE"]);
  assert.deepEqual(j.sentinel, { session: "session_01Sent", at: "2026-12-11T07:00Z", watch: [9428, 9444] });
  assert.equal(watchState(1, null), "?");
  const merged = run(["9428"], map);
  assert.equal(merged.out.length, 1, "a merged PR reads no Board");
});

test("--sentinel-block prints the block for the watch file, an empty file as none, and needs a session", () => {
  const opts = (text) => ({ read: () => { if (text === null) throw Object.assign(new Error("nope"), { code: "ENOENT" }); return text; }, now: () => new Date("2026-12-11T07:00:30Z") });
  const a = run(["--sentinel-block", "w.txt", "--session", "session_01Sent"], {}, opts("#9444 659de914\n"));
  assert.equal(a.code, 0);
  assert.equal(a.out[0], "```sentinel\nsession: session_01Sent\nat: 2026-12-11T07:00Z\nwatch: #9444@659de914\n```");
  assert.equal(run(["--sentinel-block", "w.txt", "--session", "session_01Sent"], {}, opts("")).out[0].split("\n")[3], "watch: none");
  assert.equal(run(["--sentinel-block", "w.txt"], {}, opts("")).code, 2);
});

test("a value flag's value is never a PR token: --session without --sentinel-block names the misuse (#13120 m1)", () => {
  assert.deepEqual(positionals(["9444", "--session", "session_abc", "--json", "9428"], ["--session"]), ["9444", "9428"]);
  const a = run(["9444", "--session", "session_abc"], {});
  assert.equal(a.code, 2);
  assert.match(a.out[0], /^--session needs --sentinel-block\n/);
  assert.doesNotMatch(a.out[0], /a PR number is digits/);
  assert.match(run(["9444", "--publish"], {}).out[0], /^--publish needs --sentinel-block/);
});

test("#15012 R38: a missing watch file is exit 2 with no block, never `watch: none` at exit 0", () => {
  const read = () => { throw Object.assign(new Error("ENOENT: no such file"), { code: "ENOENT" }); };
  const posted = [];
  for (const extra of [[], ["--publish"]]) {
    const r = run(["--sentinel-block", "scratch/sentinel/watch.txt", "--session", "session_01Sent", ...extra], board([BLOCK]),
      { read, post: (b) => { posted.push(b); return { json: {} }; }, patch: (id, b) => { posted.push(b); return { json: {} }; } });
    assert.equal(r.code, 2, r.out.join("\n"));
    assert.deepEqual(r.out.map((l) => l.split(" (")[0]), ["scratch/sentinel/watch.txt: no such watch file, nothing printed or published"], "one line, no block");
  }
  assert.deepEqual(posted, [], "nothing reached the Board");
});

test("#15012 R40: a block naming another account is skipped; one naming none still counts", () => {
  const blk = (session, account, watch) => sentinelBlock(watchEntries(watch), { session, at: "2026-12-25T07:00Z", account });
  const mine = blk("session_01Mine", "fullaccess-h", "#9444 659de914"), theirs = blk("session_01Theirs", "w-i", "#7000 aaaaaaaa");
  assert.equal(mine.split("\n")[2], "account: fullaccess-h");
  assert.equal(parseSentinelBlock(mine).account, "fullaccess-h");
  assert.equal(parseSentinelBlock(BLOCK).account, null);
  const by = (body) => ({ body, user: { login: "brycejmurrin" } });
  const comments = [by(BLOCK), by(mine), by(theirs)];
  assert.equal(newestSentinel(comments).session, "session_01Theirs", "unscoped: the newest of any account (the old read)");
  assert.equal(newestSentinel(comments, { account: "fullaccess-h" }).session, "session_01Mine");
  assert.equal(newestSentinel(comments, { account: "w-i" }).session, "session_01Theirs");
  assert.equal(newestSentinel([by(mine), by(BLOCK)], { account: "w-i" }).session, "session_01Sent", "a block with no account: line is any account's");
  assert.equal(newestSentinel([by(mine)], { account: "w-i" }), null);
  const map = { ...board([theirs, mine]), "pulls/9444": pull() };
  const watched = (argv, opts) => JSON.parse(run([...argv, "--json"], map, opts).out[0]).prs[0].watched;
  assert.equal(watched(["9444"]), "NONE", "no account named: the newest block, as before");
  assert.equal(watched(["9444", "--account", "fullaccess-h"]), "sentinel@659de914");
  assert.equal(watched(["9444"], { env: { APEX_ACCOUNT: "fullaccess-h" } }), "sentinel@659de914");
  assert.equal(run(["9444", "--account", "nope"], map).code, 2);
  assert.equal(readerAccount("", {}), "", "the file's default is never guessed: a worker names no account");
  assert.equal(readerAccount("w-i", {}), "w-i");
  const w = run(["--sentinel-block", "w.txt", "--session", "session_01Sent", "--account", "w-i"], {}, { read: () => "#1 aaaaaaaa\n", now: () => new Date("2026-12-25T07:00:30Z") });
  assert.equal(w.out[0], "```sentinel\nsession: session_01Sent\naccount: w-i\nat: 2026-12-25T07:00Z\nwatch: #1@aaaaaaaa\n```");
});

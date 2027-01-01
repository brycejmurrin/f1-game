import { test } from "node:test";
import assert from "node:assert/strict";
import { main, findSeatComment } from "../../tools/ci/pr-line.mjs";
import { withFooter } from "../../tools/ci/lib/write-guard.mjs";

// A fake Board (#1780): `comments` is its one page. D-089 C4: a seat keeps ONE ```sentinel comment and PATCHes it.
const SEAT = "session_abcdef12";
const block = (session) => "```sentinel\nsession: " + session + "\nat: 2026-12-12T09:00Z\nwatch: #9444@11111111\n```";
const board = (comments, { error = null } = {}) => (u) => {
  if (error) return { error };
  if (u === "issues/1780") return { json: { comments: comments.length } };
  if (/^issues\/1780\/comments\?per_page=100&page=1$/.test(u)) return { json: comments };
  return { error: `unexpected ${u}` };
};
const opts = (posted, patched, out, comments, extra = {}) => ({ log: (l) => out.push(l), read: () => "#10858 abcd1234\n",
  now: () => new Date("2026-12-12T10:00:00Z"), request: board(comments, extra),
  post: (n, body) => { posted.push([n, body]); return { json: { html_url: "u" } }; },
  patch: (id, body) => { patched.push([id, body]); return { json: { html_url: `c${id}` } }; } });
const ARGS = ["--sentinel-block", "w.txt", "--session", SEAT, "--publish"];
const OTHERS = [{ id: 1, user: { login: "brycejmurrin" }, body: block("session_zzzzzz99") }, { id: 2, user: { login: "brycejmurrin" }, body: "chat" }];

test("--publish with no block of this seat's on the Board posts one through gh-post", () => {
  const posted = [], patched = [], out = [];
  assert.equal(main(ARGS, opts(posted, patched, out, OTHERS)), 0);
  assert.equal(patched.length, 0);
  assert.equal(posted.length, 1);
  assert.equal(posted[0][0], 1780);
  assert.equal(posted[0][1].split("\n").find((l) => l.startsWith("watch:")), "watch: #10858@abcd1234");
});

test("--publish PATCHes this seat's existing block (the newest, by a Board login) and posts nothing", () => {
  const posted = [], patched = [], out = [];
  const comments = [{ id: 5, user: { login: "brycejmurrin" }, body: block(SEAT) }, ...OTHERS,
    { id: 7, user: { login: "brycejmurrin" }, body: block(SEAT) }, { id: 8, user: { login: "someone-else" }, body: block(SEAT) }];
  assert.deepEqual(findSeatComment(SEAT, board(comments)), { id: 7 });
  assert.equal(main(ARGS, opts(posted, patched, out, comments)), 0);
  assert.equal(posted.length, 0);
  assert.deepEqual(patched.map(([id]) => id), [7]);
  assert.equal(patched[0][1], withFooter("```sentinel\nsession: session_abcdef12\nat: 2026-12-12T10:00Z\nwatch: #10858@abcd1234\n```"));
  assert.equal(out.at(-1), "c7");
  // --dry-run names the comment it would PATCH and writes nothing.
  const p2 = [], d2 = [], o2 = [];
  assert.equal(main([...ARGS, "--dry-run"], opts(p2, d2, o2, comments)), 0);
  assert.deepEqual([p2.length, d2.length], [0, 0]);
  assert.equal(o2[0].split("\n")[0], "pr-line --dry-run: would PATCH #1780 comment 7:");
});

test("--publish writes nothing when the Board cannot be read (a post could duplicate the seat's block)", () => {
  const posted = [], patched = [], out = [];
  assert.equal(main(ARGS, opts(posted, patched, out, [], { error: "HTTP 502" })), 3);
  assert.deepEqual([posted.length, patched.length], [0, 0]);
  assert.equal(out[0], "--publish: could not read the Board, nothing written (a new post could duplicate the seat's block): #1780: HTTP 502");
});

// #16364 item 2: a seat comment older than two pages is found and PATCHed, never posted again.
test("findSeatComment finds a seat older than two pages; --publish PATCHes it and posts nothing", () => {
  const seatBody = block(SEAT);
  const pages = {
    1: [{ id: 42, user: { login: "brycejmurrin" }, body: seatBody }],
    2: Array.from({ length: 100 }, (_, i) => ({ id: 102 + i, user: { login: "brycejmurrin" }, body: "n" })),
    3: [{ id: 202, user: { login: "brycejmurrin" }, body: "chat" }],
  };
  const request = (u) => {
    if (u === "issues/1780") return { json: { comments: 201 } };
    const m = /^issues\/1780\/comments\?per_page=100&page=(\d+)$/.exec(u);
    return m ? { json: pages[Number(m[1])] } : { error: `unexpected ${u}` };
  };
  assert.deepEqual(findSeatComment(SEAT, request), { id: 42 });
  const posted = [], patched = [], out = [];
  assert.equal(main(ARGS, { log: (l) => out.push(l), read: () => "#10858 abcd1234\n",
    now: () => new Date("2026-12-12T10:00:00Z"), request,
    post: (n, body) => { posted.push([n, body]); return { json: { html_url: "u" } }; },
    patch: (id, body) => { patched.push([id, body]); return { json: { html_url: `c${id}` } }; } }), 0);
  assert.equal(posted.length, 0);
  assert.deepEqual(patched.map(([id]) => id), [42]);
});

test("findSeatComment past SEAT_COMMENT_PAGES is unread; --publish writes nothing", () => {
  const request = (u) => {
    if (u === "issues/1780") return { json: { comments: 5001 } };
    const m = /^issues\/1780\/comments\?per_page=100&page=(\d+)$/.exec(u);
    return m ? { json: Array.from({ length: 100 }, (_, i) => ({ id: Number(m[1]) * 100 + i, user: { login: "brycejmurrin" }, body: "n" })) } : { error: `unexpected ${u}` };
  };
  assert.deepEqual(findSeatComment(SEAT, request), { error: "#1780: seat comment unread past page 2 (5001 comments)" });
  const posted = [], patched = [], out = [];
  assert.equal(main(ARGS, { log: (l) => out.push(l), read: () => "#10858 abcd1234\n",
    now: () => new Date("2026-12-12T10:00:00Z"), request,
    post: (n, body) => { posted.push([n, body]); return { json: { html_url: "u" } }; },
    patch: (id, body) => { patched.push([id, body]); return { json: { html_url: `c${id}` } }; } }), 3);
  assert.deepEqual([posted.length, patched.length], [0, 0]);
  assert.equal(out[0], "--publish: could not read the Board, nothing written (a new post could duplicate the seat's block): #1780: seat comment unread past page 2 (5001 comments)");
});

test("--publish --dry-run with no seat block posts nothing; without --publish the block is printed", () => {
  const posted = [], out = [];
  assert.equal(main([...ARGS, "--dry-run"], opts(posted, [], out, OTHERS)), 0);
  assert.equal(posted.length, 0);
  const out2 = [];
  main(["--sentinel-block", "w.txt", "--session", SEAT], opts([], [], out2, OTHERS));
  assert.equal(out2[0], "```sentinel\nsession: session_abcdef12\nat: 2026-12-12T10:00Z\nwatch: #10858@abcd1234\n```");
});

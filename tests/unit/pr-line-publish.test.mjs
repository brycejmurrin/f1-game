import { test } from "node:test";
import assert from "node:assert/strict";
import { main } from "../../tools/ci/pr-line.mjs";

const opts = (posted, out) => ({ log: (l) => out.push(l), read: () => "#10858 abcd1234\n", now: () => new Date("2026-12-12T10:00:00Z"),
  post: (n, body) => { posted.push([n, body]); return { json: { html_url: "u" } }; } });

test("--publish posts the sentinel block on the Board through gh-post", () => {
  const posted = [], out = [];
  const code = main(["--sentinel-block", "w.txt", "--session", "session_abcdef12", "--publish"], opts(posted, out));
  assert.equal(code, 0);
  assert.equal(posted.length, 1);
  assert.equal(posted[0][0], 1780);
  assert.equal(posted[0][1].split("\n").find((l) => l.startsWith("watch:")), "watch: #10858@abcd1234");
});

test("--publish --dry-run posts nothing; without --publish the block is printed", () => {
  const posted = [], out = [];
  assert.equal(main(["--sentinel-block", "w.txt", "--session", "session_abcdef12", "--publish", "--dry-run"], opts(posted, out)), 0);
  assert.equal(posted.length, 0);
  const out2 = [];
  main(["--sentinel-block", "w.txt", "--session", "session_abcdef12"], opts([], out2));
  assert.equal(out2[0], "```sentinel\nsession: session_abcdef12\nat: 2026-12-12T10:00Z\nwatch: #10858@abcd1234\n```");
});

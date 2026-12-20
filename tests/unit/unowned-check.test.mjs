// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
// unowned-check.mjs (#10725 F2): one line per PR from a fixture, REST stubbed, no network.
// Head sha, draft, labels, and non-plain config paths only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { main, checkLine } from "../../tools/ci/unowned-check.mjs";

const SHA = "a".repeat(40);
const SHA2 = "b".repeat(40);

const PULLS = {
  12: { draft: false, head: { sha: SHA }, labels: [{ name: "lane:cursor" }, { name: "land" }] },
  13: { draft: true, head: { sha: SHA2 }, labels: [] },
};

const FILES = {
  12: [
    { filename: "docs/PHYSICS.md" },
    { filename: "tools/ci/merge-gate.mjs", previous_filename: "tools/ci/github-token.mjs" },
    { filename: "tools/ci/brief.mjs" },
  ],
  13: [{ filename: "js/ui/hud.js" }, { filename: "css/hud.css" }],
};

function stub(missing = new Set()) {
  const calls = [];
  const request = (p) => {
    calls.push(p);
    const path = p.split("?")[0];
    const files = /^pulls\/(\d+)\/files$/.exec(path);
    const pull = /^pulls\/(\d+)$/.exec(path);
    const n = Number((files || pull)?.[1]);
    if (missing.has(n) && pull) return { error: "HTTP 404" };
    if (files) return { json: FILES[n] || [] };
    if (pull) return PULLS[n] ? { json: PULLS[n] } : { error: "HTTP 404" };
    return { error: `unexpected ${p}` };
  };
  return { calls, request };
}

test("one line per PR: head sha, draft, labels, non-plain config paths only", () => {
  const line = checkLine(12, PULLS[12], FILES[12]);
  assert.equal(line.ok, true);
  assert.equal(line.line, `#12 ${SHA} draft=false labels=land,lane:cursor config=tools/ci/brief.mjs:routine,tools/ci/github-token.mjs:protected,tools/ci/merge-gate.mjs:protected`);
  assert.equal(checkLine(13, PULLS[13], FILES[13]).line, `#13 ${SHA2} draft=true labels=- config=-`);
});

test("main prints one line per PR from stubbed REST and a tally", () => {
  const { calls, request } = stub();
  const out = [];
  const code = main(["13", "12"], { log: (l) => out.push(l), request });
  assert.equal(code, 0);
  assert.deepEqual(out, [
    `#13 ${SHA2} draft=true labels=- config=-`,
    `#12 ${SHA} draft=false labels=land,lane:cursor config=tools/ci/brief.mjs:routine,tools/ci/github-token.mjs:protected,tools/ci/merge-gate.mjs:protected`,
    "= unowned-check 2 ok, 0 unread",
  ]);
  assert.deepEqual(calls.map((p) => p.split("?")[0]), ["pulls/13", "pulls/13/files", "pulls/12", "pulls/12/files"]);
  assert.ok(calls.every((p) => p.startsWith("pulls/")), "REST only, under pulls/");
});

test("an unreadable PR is one UNREAD line; the others still print; usage exits 2", () => {
  const { request } = stub(new Set([12]));
  const out = [];
  assert.equal(main(["12", "13"], { log: (l) => out.push(l), request }), 3);
  assert.equal(out[0], "#12 UNREAD — pulls/12: HTTP 404");
  assert.equal(out[1], `#13 ${SHA2} draft=true labels=- config=-`);
  assert.equal(out[2], "= unowned-check 1 ok, 1 unread");
  const usage = [];
  for (const argv of [[], ["x"], ["--json", "1"], ["0"]]) assert.equal(main(argv, { log: (l) => usage.push(l), request }), 2, argv.join(" "));
  assert.ok(usage[0].startsWith("usage:"));
});

// gh-post --new-issue and --each (#9588 m1): the create request, ONE label POST per issue (#9594, Bryce's N5), the
// --each order and its stop at the first failure, --dry-run for both, and the refusals. No network: `api` is a stand-in.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { main, leftFile, eachPlan, resolveBodyPath, createLabelsRefusal, routeRefusal } from "../../tools/ci/gh-post.mjs";
import { FOOTER } from "../../tools/ci/lib/write-guard.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

const rig = ({ fail = () => false, files = {}, dir = [] } = {}) => {
  const calls = [], out = [];
  const api = (p, o = {}) => {
    calls.push([o.method || "GET", p, o.body]);
    const f = fail(p);
    if (f) return f === true ? { error: "HTTP 422", status: 422, message: "nope" } : f;
    if (p === "issues") return { json: { number: 77, html_url: "u/77" } };
    return { json: { html_url: `u/${p}` } };
  };
  const readFile = (f) => { const k = path.basename(f); if (!(k in files)) throw new Error("ENOENT"); return files[k]; };
  const wrote = [];
  const run = (argv) => main(argv, { api, readFile, readDir: () => dir, writeFile: (f, t) => { wrote.push([path.basename(f), t]); files[path.basename(f)] = t; }, log: (l) => out.push(l), root: "/repo" });
  return { calls, out, run, wrote };
};

test("--new-issue: one create request with the footer once, then ONE label POST carrying every --label; prints the number", () => {
  const r = rig({ files: { "b.md": "Body\n" } });
  assert.equal(r.run(["--new-issue", "--title", "T", "--body-file", "scratch/b.md", "--label", "bug", "--label", "area:ui"]), 0);
  assert.deepEqual(r.calls, [
    ["POST", "issues", { title: "T", body: "Body" + FOOTER }],
    ["POST", "issues/77/labels", { labels: ["bug", "area:ui"] }],
  ]);
  assert.equal(r.out.at(-1), "created #77 u/77");
  const bare = rig({ files: { "b.md": "Body" } });
  assert.equal(bare.run(["--new-issue", "--title", "T", "--body-file", "b.md"]), 0);
  assert.equal(bare.calls.length, 1, "no --label: no label POST");
});

test("--new-issue refuses before any call: owner/orchestrator labels, decision: body, empty body, missing title", () => {
  const r = rig({ files: { "b.md": "Body", "d.md": "decision: A", "e.md": " \n" } });
  for (const l of ["hold", "config-ok", "priority", "Ratchet-Raise"]) {
    assert.equal(r.run(["--new-issue", "--title", "T", "--body-file", "b.md", "--label", "bug", "--label", l]), 1, l);
  }
  assert.equal(r.run(["--new-issue", "--title", "T", "--body-file", "d.md"]), 1);
  assert.equal(r.run(["--new-issue", "--title", "T", "--body-file", "e.md"]), 1);
  assert.equal(r.run(["--new-issue", "--body-file", "b.md"]), 1);
  assert.equal(r.run(["--new-issue", "--title", "T", "--body-file", "b.md", "--issue", "3"]), 1, "two modes");
  assert.equal(r.run(["--issue", "3", "--label", "bug"]), 1, "--label only with --new-issue");
  assert.deepEqual(r.calls, []);
  assert.equal(createLabelsRefusal(["bug", "area:ui", "source:hunt", "land"]), null);
});

test("--new-issue: a failed label POST names the created issue and exits 3; a failed create exits 3", () => {
  const r = rig({ files: { "b.md": "Body" }, fail: (p) => p.endsWith("/labels") });
  assert.equal(r.run(["--new-issue", "--title", "T", "--body-file", "b.md", "--label", "bug"]), 3);
  assert.equal(r.out.at(-1), 'gh-post: created #77 u/77 but adding labels [bug] failed: HTTP 422: nope; repair: gh api -X POST repos/brycejmurrin/f1-game/issues/77/labels -f "labels[]=bug"');
  const c = rig({ files: { "b.md": "Body" }, fail: (p) => p === "issues" });
  assert.equal(c.run(["--new-issue", "--title", "T", "--body-file", "b.md", "--label", "bug"]), 3);
  assert.equal(c.calls.length, 1, "no label POST after a failed create");
});

test("--new-issue --dry-run prints the create and the one label call and writes nothing", () => {
  const r = rig({ files: { "b.md": "Body" } });
  assert.equal(r.run(["--new-issue", "--title", "T", "--body-file", "b.md", "--label", "bug", "--label", "area:ui", "--dry-run"]), 0);
  assert.deepEqual(r.calls, []);
  assert.equal(r.out[0].split("\n")[0], 'gh-post --dry-run: would create issue "T" then POST labels [bug, area:ui] in one call:');
});

test("resolveBodyPath: as written when it exists, else under the repo root", () => {
  const has = (set) => (p) => set.includes(p);
  assert.equal(resolveBodyPath("scratch/b.md", { root: "/repo", exists: has([path.resolve("scratch/b.md")]) }), path.resolve("scratch/b.md"));
  assert.equal(resolveBodyPath("scratch/b.md", { root: "/repo", exists: has(["/repo/scratch/b.md"]) }), "/repo/scratch/b.md");
  assert.equal(resolveBodyPath("/abs/b.md", { root: "/repo", exists: has([]) }), "/abs/b.md");
});

test("--each: posts <n>.md on issue n in ascending n, footer once, ignoring other names", () => {
  const files = { "120.md": "c", "9.md": "a", "33.md": "b" + FOOTER };
  const r = rig({ files, dir: ["120.md", "notes.txt", "9.md", "33.md"] });
  assert.equal(r.run(["--each", "scratch/posts"]), 0);
  assert.deepEqual(r.calls, [
    ["POST", "issues/9/comments", { body: "a" + FOOTER }],
    ["POST", "issues/33/comments", { body: "b" + FOOTER }],
    ["POST", "issues/120/comments", { body: "c" + FOOTER }],
  ]);
  assert.equal(r.out[0], "gh-post --each: ignoring notes.txt (not <n>.md)");
  assert.deepEqual(eachPlan(["2.md", "10.md", "x.md"]), { files: [{ n: 2, file: "2.md" }, { n: 10, file: "10.md" }], ignored: ["x.md"] });
});

test("--each stops at the first failure and lists what it did not post", () => {
  const r = rig({ files: { "1.md": "a", "2.md": "b", "3.md": "c" }, dir: ["1.md", "2.md", "3.md"], fail: (p) => p === "issues/2/comments" });
  assert.equal(r.run(["--each", "d"]), 3);
  assert.deepEqual(r.calls.map((c) => c[1]), ["issues/1/comments", "issues/2/comments"]);
  assert.equal(r.out.at(-1), "gh-post --each: stopped; not posted: 2.md, 3.md");
});

test("--each refuses before posting any: a decision: or empty file, an empty dir; --dry-run posts nothing", () => {
  const dec = rig({ files: { "1.md": "a", "2.md": "decision: A" }, dir: ["1.md", "2.md"] });
  assert.equal(dec.run(["--each", "d"]), 1);
  const empty = rig({ files: { "1.md": "a", "2.md": "  " }, dir: ["1.md", "2.md"] });
  assert.equal(empty.run(["--each", "d"]), 1);
  const none = rig({ dir: ["x.txt"] });
  assert.equal(none.run(["--each", "d"]), 1);
  const dry = rig({ files: { "4.md": "a", "5.md": "b" }, dir: ["5.md", "4.md"] });
  assert.equal(dry.run(["--each", "d", "--dry-run"]), 0);
  assert.deepEqual(dry.out.map((l) => l.replace(/ \(\d+ chars\)$/, "")), ["gh-post --dry-run: would post 4.md on #4", "gh-post --dry-run: would post 5.md on #5"]);
  assert.equal(dec.calls.length + empty.calls.length + none.calls.length + dry.calls.length, 0);
});

test("a hand-written claims or adopts comment is refused toward its one route (retro B2 row 9); --each too", () => {
  const r = rig({ files: { "a.md": "adopts PR #12 — cloud:session_X\n", "c.md": "claims #34 — cloud:session_X", "n.md": "Plan: claims later" } });
  assert.equal(r.run(["--pr", "12", "--body-file", "a.md"]), 1);
  assert.equal(r.out.at(-1), "gh-post refused: an adopts comment has one route, which checks the lease first: node tools/ci/gh-body.mjs --adopt --pr 12 --lease 4h");
  assert.equal(r.run(["--issue", "34", "--body-file", "c.md"]), 1);
  assert.equal(r.out.at(-1), "gh-post refused: a claims comment has one route, which checks for a live claim or open PR and adds the label: node tools/ci/claim.mjs 34");
  assert.deepEqual(r.calls, []);
  assert.equal(r.run(["--issue", "34", "--body-file", "n.md"]), 0, "mentioning claims mid-line is an ordinary comment");
  assert.equal(routeRefusal("note\n\nadopts PR #9 — cursor:bc-1"), "refused: an adopts comment has one route, which checks the lease first: node tools/ci/gh-body.mjs --adopt --pr 9 --lease 4h");
  assert.equal(routeRefusal("released #9"), null);
  const e = rig({ files: { "5.md": "ok", "6.md": "claims #6 — cloud:session_Y" }, dir: ["5.md", "6.md"] });
  assert.equal(e.run(["--each", "d"]), 1);
  assert.deepEqual(e.calls, []);
});

test("a plain post and --each resolve a relative path under the repo root from another cwd (#13115 m1)", () => {
  const root = mkTmpDir("gh-post-root-");
  fs.mkdirSync(path.join(root, "scratch", "each"), { recursive: true });
  fs.writeFileSync(path.join(root, "scratch", "b.md"), "relative body\n");
  fs.writeFileSync(path.join(root, "scratch", "each", "7.md"), "each body\n");
  const out = [];
  const log = (l) => out.push(l);
  const api = () => { throw new Error("no write on --dry-run"); };
  assert.equal(main(["--pr", "12", "--body-file", "scratch/b.md", "--dry-run"], { api, log, root }), 0, out.join("\n"));
  assert.deepEqual(out.at(-1).split("\n").slice(0, 2), ["gh-post --dry-run: would post on #12:", "relative body"]);
  assert.equal(main(["--each", "scratch/each", "--dry-run"], { api, log, root }), 0, out.join("\n"));
  assert.equal(out.at(-1).replace(/ \(\d+ chars\)$/, ""), "gh-post --dry-run: would post 7.md on #7");
});

test("a failed plain post prints GitHub's message, not only the status (#13115 m2)", () => {
  const r = rig({ fail: (p) => p === "issues/12/comments", files: { "b.md": "hello" } });
  assert.equal(r.run(["--pr", "12", "--body-file", "b.md"]), 3);
  assert.equal(r.out.at(-1), "gh-post: posting on #12 failed: HTTP 422: nope");
});

test("--batch over 3 rows: 3 creates in order, each row's labels in one POST, the numbers printed (#13553 I2)", () => {
  const files = { "a.md": "A", "b.md": "B", "c.md": "C", "rows.json": JSON.stringify([
    { title: "One", bodyFile: "a.md", labels: ["bug", "area:ui"] },
    { title: "Two", bodyFile: "b.md" },
    { title: "Three", bodyFile: "c.md", labels: ["enhancement"] },
  ]) };
  let k = 0;
  const calls = [], out = [];
  const api = (p, o = {}) => { calls.push([o.method, p, o.body]); return p === "issues" ? { json: { number: 100 + ++k, html_url: `u/${100 + k}` } } : { json: {} }; };
  const readFile = (f) => { const b = path.basename(f); if (!(b in files)) throw new Error("ENOENT"); return files[b]; };
  assert.equal(main(["--batch", "scratch/rows.json"], { api, readFile, log: (l) => out.push(l), root: "/repo" }), 0);
  assert.deepEqual(calls, [
    ["POST", "issues", { title: "One", body: "A" + FOOTER }],
    ["POST", "issues/101/labels", { labels: ["bug", "area:ui"] }],
    ["POST", "issues", { title: "Two", body: "B" + FOOTER }],
    ["POST", "issues", { title: "Three", body: "C" + FOOTER }],
    ["POST", "issues/103/labels", { labels: ["enhancement"] }],
  ]);
  assert.equal(out.at(-1), "gh-post --batch: filed #101 #102 #103");
});

test("--batch stops at the first failure and lists the rows not filed; refusals and bad rows file nothing", () => {
  const rows = (r) => JSON.stringify(r);
  const three = rows([{ title: "One", bodyFile: "a.md" }, { title: "Two", bodyFile: "a.md", labels: ["bug"] }, { title: "Three", bodyFile: "a.md" }]);
  const r = rig({ files: { "a.md": "A", "rows.json": three }, fail: (p) => p === "issues/77/labels" });
  assert.equal(r.run(["--batch", "rows.json"]), 3);
  assert.deepEqual(r.calls.map((c) => c[1]), ["issues", "issues", "issues/77/labels"], "row 1 created, row 2 created but labels failed, row 3 never");
  assert.equal(r.out.at(-3), 'gh-post --batch: stopped; not filed: "Three"');
  const c = rig({ files: { "a.md": "A", "rows.json": three }, fail: (p) => p === "issues" });
  assert.equal(c.run(["--batch", "rows.json"]), 3);
  assert.equal(c.calls.length, 1, "a failed create stops the batch");
  assert.equal(c.out.at(-2), 'gh-post --batch: stopped; not filed: "One", "Two", "Three"');
  for (const bad of [rows([{ title: "One", bodyFile: "a.md", labels: ["hold"] }]), rows([{ title: "One", bodyFile: "d.md" }]), rows([{ title: "One" }]), rows([]), "not json"]) {
    const x = rig({ files: { "a.md": "A", "d.md": "decision: A", "rows.json": bad } });
    assert.equal(x.run(["--batch", "rows.json"]), 1, bad);
    assert.deepEqual(x.calls, [], bad);
  }
  const dry = rig({ files: { "a.md": "A", "rows.json": three } });
  assert.equal(dry.run(["--batch", "rows.json", "--dry-run"]), 0);
  assert.deepEqual(dry.calls, []);
  assert.equal(dry.out.length, 3);
  assert.equal(rig().run(["--batch", "rows.json", "--body-file", "a.md"]), 1, "--batch takes no --body-file");
});

// ── #15023 (hunt #15012 R41, R43, R45; R44 is the page rule). Exact lines, no string pins but R44's page read. ──
const THREE = [{ title: "One", bodyFile: "a.md" }, { title: "Two", bodyFile: "a.md", labels: ["bug", "area:ui"] }, { title: "Three", bodyFile: "a.md" }];
const NEWEST = "gh api 'repos/brycejmurrin/f1-game/issues?state=all&sort=created&per_page=5' --jq '.[]|[.number,.title]|@tsv'";
const REPAIR = 'gh api -X POST repos/brycejmurrin/f1-game/issues/77/labels -f "labels[]=bug" -f "labels[]=area:ui"';

test("#15023 R41: a stopped --batch writes <rows>.left.json with the rows not created, and re-running it files only those", () => {
  assert.equal(leftFile("/s/rows.json"), "/s/rows.left.json");
  assert.equal(leftFile("/s/rows.left.json"), "/s/rows.left.json", "a left file is rewritten in place");
  const r = rig({ files: { "a.md": "A", "rows.json": JSON.stringify(THREE) }, fail: (p) => p === "issues/77/labels" });
  assert.equal(r.run(["--batch", "rows.json"]), 3);
  assert.deepEqual(r.wrote.map((w) => [w[0], JSON.parse(w[1])]), [["rows.left.json", [THREE[2]]]], "rows 1 and 2 exist: only row 3 is left");
  assert.equal(r.out.at(-2), `gh-post --batch: wrote the 1 row(s) left; re-run: node tools/ci/gh-post.mjs --batch ${path.resolve("rows.left.json")}`);
  const again = rig({ files: { "a.md": "A", "rows.left.json": r.wrote[0][1] } });
  assert.equal(again.run(["--batch", "rows.left.json"]), 0);
  assert.deepEqual(again.calls.map((c) => [c[1], c[2].title]), [["issues", "Three"]]);
  assert.deepEqual(again.wrote, [], "a clean run writes no left file");
  const c = rig({ files: { "a.md": "A", "rows.json": JSON.stringify(THREE) }, fail: (p) => p === "issues" });
  assert.equal(c.run(["--batch", "rows.json"]), 3);
  assert.deepEqual(JSON.parse(c.wrote[0][1]), THREE, "a refused create leaves every row");
});

test("#15023 R45: a create that timed out or returned 5xx is 'may exist', never 'not filed'; a 4xx stays not filed", () => {
  for (const [err, text] of [[{ error: "HTTP 502", status: 502 }, "HTTP 502"], [{ error: "curl: (28) Operation timed out" }, "curl: (28) Operation timed out"]]) {
    const r = rig({ files: { "a.md": "A", "rows.json": JSON.stringify(THREE) }, fail: (p) => p === "issues" && err });
    assert.equal(r.run(["--batch", "rows.json"]), 3);
    assert.deepEqual(r.out, [
      `gh-post --batch: row 1 "One": creating the issue failed: ${text}; it may exist (no clear refusal): read the newest issues before any re-run: ${NEWEST}`,
      'gh-post --batch: stopped; not filed: "Two", "Three"',
      'gh-post --batch: row 1 "One" may exist: if it does, delete the first row of the left file before the re-run',
      `gh-post --batch: wrote the 3 row(s) left; re-run: node tools/ci/gh-post.mjs --batch ${path.resolve("rows.left.json")}`,
    ]);
    assert.deepEqual(JSON.parse(r.wrote[0][1]), THREE, "the unconfirmed row stays first in the left file");
    const one = rig({ files: { "a.md": "A" }, fail: (p) => p === "issues" && err });
    assert.equal(one.run(["--new-issue", "--title", "T", "--body-file", "a.md"]), 3);
    assert.equal(one.out.at(-1), `gh-post: creating the issue failed: ${text}; it may exist (no clear refusal): read the newest issues before any re-run: ${NEWEST}`);
  }
  const no = rig({ files: { "a.md": "A", "rows.json": JSON.stringify(THREE) }, fail: (p) => p === "issues" });
  assert.equal(no.run(["--batch", "rows.json"]), 3);
  assert.equal(no.out[0], 'gh-post --batch: row 1 "One": creating the issue failed: HTTP 422: nope', "HTTP 422 created nothing");
  assert.equal(no.out.length, 3, "no may-exist line");
});

test("#15023 R45: a failed label POST prints the one repair command for that issue", () => {
  const r = rig({ files: { "a.md": "A", "rows.json": JSON.stringify(THREE.slice(1)) }, fail: (p) => p === "issues/77/labels" });
  assert.equal(r.run(["--batch", "rows.json"]), 3);
  assert.equal(r.out[1], `gh-post --batch: row 1 "Two": created #77 u/77 but adding labels [bug, area:ui] failed: HTTP 422: nope; repair: ${REPAIR}`);
  const one = rig({ files: { "a.md": "A" }, fail: (p) => p === "issues/77/labels" });
  assert.equal(one.run(["--new-issue", "--title", "T", "--body-file", "a.md", "--label", "bug", "--label", "area:ui"]), 3);
  assert.equal(one.out.at(-1), `gh-post: created #77 u/77 but adding labels [bug, area:ui] failed: HTTP 422: nope; repair: ${REPAIR}`);
});

test("#15023 R43: a shrink refusal on --edit-body names no flag gh-post lacks, and is a refusal (exit 1)", () => {
  const route = "gh-post has no shrink override: keep the sections the new body drops, or make the cut line by line with node tools/ci/gh-body.mjs --issue 5 --drop|--replace … --allow-shrink";
  const refusal = { error: "refused: the new body is 10 chars, under 50% of the current 900 (#9173 F1: a groom wiped 7 bodies this way); pass allowShrink: true if the cut is meant (issues/5, nothing written)", shrinkRefused: true };
  const r = rig({ files: { "b.md": "short" }, fail: (p) => p === "issues/5" && refusal });
  assert.equal(r.run(["--edit-body", "--issue", "5", "--body-file", "b.md"]), 1);
  assert.equal(r.out.at(-1), `gh-post refused: the new body is 10 chars, under 50% of the current 900 (#9173 F1: a groom wiped 7 bodies this way) (issues/5, nothing written). ${route}`);
  const unread = rig({ files: { "b.md": "short" }, fail: (p) => p === "issues/5" && { error: "shrink guard: reading the current body of issues/5 failed (HTTP 502); nothing written. Pass allowShrink: true to write unchecked", shrinkRefused: true } });
  assert.equal(unread.run(["--edit-body", "--issue", "5", "--body-file", "b.md"]), 1);
  assert.equal(unread.out.at(-1), `gh-post refused: shrink guard: reading the current body of issues/5 failed (HTTP 502); nothing written. ${route}`);
  const api = rig({ files: { "b.md": "short" }, fail: (p) => p === "issues/5" });
  assert.equal(api.run(["--edit-body", "--issue", "5", "--body-file", "b.md"]), 3, "any other failure is still an API error");
});

test("#15023 R44: the parent-alias rule has one home (fleet SKILL.md §Report lines) and a route when no orchestrator resolves", () => {
  const page = (f) => fs.readFileSync(new URL(`../../.claude/skills/fleet/${f}`, import.meta.url), "utf8");
  for (const f of ["references/hunter.md", "references/planner.md", "references/groomer.md", "references/retro.md"]) {
    assert.ok(!page(f).includes("never the parent alias"), `${f} restates the ban without its condition`);
  }
  const core = page("SKILL.md").split("## Report lines")[1].split("\n## ")[0];
  const rule = core.replace(/\s+/g, " ").split(/(?<=\.) /).filter((x) => x.toLowerCase().indexOf("parent alias") >= 0);
  assert.deepEqual(rule, ["The parent alias is the route only when it prints `= brief no-orchestrator` (no block names one); never when it resolves a session, since the launcher may have rotated or been archived."]);
});

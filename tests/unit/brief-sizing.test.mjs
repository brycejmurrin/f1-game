// #13441 Part B: a spec's rows sized against its role's budget (B2), launch dependencies (B3), the measured rowK (B1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { main, stopAtK, specRows, sizeSpec, oversizeRefusal, specDeps, depWaits, contextCaps, specShapeProblems, renderBrief, lintBrief, launchK, roomK, roomLine, skillK, STOP_AT_RE, compactStopLive } from "../../tools/ci/brief.mjs";
import * as brief from "../../tools/ci/brief.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { dependsOnIn, openDeps, sweep, render } from "../../tools/ci/ready-sweep.mjs";

const NOW = Date.parse("2026-12-18T02:00:00Z");
const SPEC = {
  kind: "ISSUE", number: 6400, role: "worker", ask: "fix all of those", askAt: "2026-12-18 01:27Z",
  task: "the tip alarm posts tip-red on the Board", scope: "ONE PR, routine paths only",
  owned: ["tools/ci/tip-alarm.mjs", "tests/unit/tip-alarm.test.mjs"], forbidden: ["tools/ci/merge-gate.mjs"],
  stopAt: "start+100k", model: "inherited", tip: { state: "green", sha: "c1e4f9590000" },
};
const CTX = { autocompactK: 224, marginK: 20, rowK: 25, firstTurnK: { worker: 100 }, caps: { worker: "start+100k" } };
const run = (spec, argv = [], api = () => ({ error: "no network in this test" })) => {
  const out = [];
  const rc = main(["render", "--spec", "s.json", "--no-dup", "--no-hold", ...argv], { log: (l) => out.push(l), read: () => JSON.stringify(spec), now: () => NOW, api });
  return { rc, out: out.join("\n") };
};

test("B1: fleet-roles.json context carries the measured rowK and its note", () => {
  const ctx = contextCaps();
  assert.ok(ctx.rowK > 0 && ctx.rowK < 100, "rowK is a k-per-row figure");
  assert.equal(typeof ctx.rowKNote, "string", "the note names its source");
});

test("B2: rows come from rows: [] first, else the distinct (X1) tags of the task", () => {
  assert.deepEqual(specRows({ rows: ["a", "b"], task: "(B1) (B2) (B3)" }), ["a", "b"]);
  assert.deepEqual(specRows({ task: "(B1) measure. (B2) size. (B3) wait. Again (B1); (E10) and (m2)." }), ["B1", "B2", "B3", "E10", "m2"]);
  assert.deepEqual(specRows({ task: "no rows (see #13441) (2026)" }), []);
  assert.deepEqual(specShapeProblems({ ...SPEC, rows: "B1" }).length, 1, "rows is a list");
});

test("B2: sizeSpec judges firstTurnK + rows × rowK against the fitted STOP AT, and splits into specs that fit", () => {
  const z = sizeSpec({ ...SPEC, rows: ["B1", "B2", "B3", "B4", "B5", "B6", "B7", "B8", "B9"] }, CTX);
  assert.equal(z.budgetK, 200);
  assert.equal(z.needK, 325);
  assert.equal(z.fits, 4);
  assert.ok(z.over);
  assert.deepEqual(z.split, [["B1", "B2", "B3", "B4"], ["B5", "B6", "B7", "B8"], ["B9"]]);
  assert.equal(oversizeRefusal(z).split(" (STOP AT")[0], "= brief oversize — 9 rows × 25k + 100k launch = 325k, past the worker budget 200k");
  assert.equal(oversizeRefusal({ ...z, over: false }), null);
  assert.equal(sizeSpec({ ...SPEC, rows: ["B1", "B2", "B3", "B4"] }, CTX).over, false, "4 × 25k fits start+100k exactly");
  assert.equal(sizeSpec({ ...SPEC, task: "no rows" }, CTX), null, "no rows: not judged");
  assert.equal(sizeSpec({ ...SPEC, rows: ["a"] }, { ...CTX, rowK: undefined }), null, "no rowK: not judged");
});

test("B2: render refuses an over-budget spec with the split; --oversize <why> launches it whole", () => {
  const rows = ["B1", "B2", "B3", "B4", "B5", "B6", "B7", "B8", "B9"];
  const no = run({ ...SPEC, rows });
  assert.equal(no.rc, 1);
  assert.equal(no.out.split("\n").at(-1).slice(0, 26), "= brief oversize — 9 rows ");
  const yes = run({ ...SPEC, rows }, ["--oversize", "Bryce asked for one PR"]);
  assert.equal(yes.rc, 0, yes.out);
  const lines = yes.out.split("\n");
  assert.equal(lines.filter((l) => l.startsWith("warning: oversize launch") && l.endsWith("on --oversize: Bryce asked for one PR")).length, 1);
  assert.equal(lines.find((l) => l.startsWith("ROWS:")), `ROWS: ${rows.join(", ")} (push at each finished row)`);
  assert.equal(run({ ...SPEC, rows: ["B1", "B2"] }).rc, 0, "a spec that fits renders");
  assert.equal(run({ ...SPEC, rows }, ["--oversize"]).rc, 2, "--oversize needs its why");
});

// GitHub's answers: issues/<n> serves issues and PRs (a PR's row carries pull_request.merged_at), pulls/<n> is a 404 for an issue.
const DEP_ROWS = { 1: { state: "open", pull_request: { merged_at: null } }, 2: { state: "closed", pull_request: { merged_at: "2026-12-18T00:00:00Z" } },
  3: { state: "closed", pull_request: { merged_at: null } }, 4: { state: "open" }, 5: { state: "closed" } };
const depApi = (p) => {
  const [, kind, n] = /^(pulls|issues)\/(\d+)$/.exec(p) || [], row = DEP_ROWS[n];
  if (!row || (kind === "pulls" && !row.pull_request)) return { error: "404" };
  return { json: kind === "pulls" ? { state: row.state, merged_at: row.pull_request.merged_at } : row };
};

test("#16676 m1: an issue in dependsOn waits while it is open and passes once closed; a PR keeps its rules", () => {
  const r = (n) => run({ ...SPEC, dependsOn: [n] }, [], depApi);
  const waits = (x) => x.out.split("\n").filter((l) => l.startsWith("WAIT #"));
  const open = r(4);
  assert.equal(open.rc, 2, open.out);
  assert.deepEqual(waits(open), ["WAIT #4 — an open issue: launch once it closes (or render --no-wait)"]);
  const closed = r(5);
  assert.equal(closed.rc, 0, closed.out);
  assert.ok(!closed.out.includes("dependsOn #5"), "a closed issue leaves no note");
  assert.deepEqual([r(1).rc, r(2).rc, r(3).rc], [2, 0, 0], "an open, a merged and a closed unmerged PR");
  assert.deepEqual(waits(r(1)), ["WAIT #1 — open and unmerged: launch once it merges (or render --no-wait)"]);
  assert.equal(r(3).out.split("\n").filter((l) => l.startsWith("warning: dependsOn #3 closed unmerged")).length, 1);
});

test("B3: dependsOn — WAIT while a named PR is open and unmerged, --no-wait overrides, merged passes", () => {
  const api = depApi;
  assert.deepEqual(specDeps({ dependsOn: [1, "#2"] }), [1, 2]);
  assert.equal(specShapeProblems({ ...SPEC, dependsOn: ["x"] }).length, 1, "dependsOn is a list of numbers");
  const d = depWaits({ dependsOn: [1, 2, 3] }, (n) => api(`issues/${n}`));
  assert.deepEqual(d.wait, ["WAIT #1 — open and unmerged: launch once it merges (or render --no-wait)"]);
  assert.equal(d.notes.length, 1, "#3 closed unmerged is a note, not a wait");
  const wait = run({ ...SPEC, dependsOn: [1, 2] }, [], api);
  assert.equal(wait.rc, 2);
  assert.deepEqual(wait.out.split("\n").filter((l) => l.startsWith("WAIT #")), d.wait.slice(0, 1));
  assert.equal(wait.out.split("\n").at(-1).split(";")[0], "= brief waiting — 1 dependsOn issue(s) or PR(s) still open");
  const forced = run({ ...SPEC, dependsOn: [1] }, ["--no-wait"], api);
  assert.equal(forced.rc, 0, forced.out);
  assert.equal(forced.out.split("\n").find((l) => l.startsWith("DEPENDS ON:")).split(" (")[0], "DEPENDS ON: #1 — once it closes or merges, sync onto it");
  assert.equal(run({ ...SPEC, dependsOn: [2] }, [], api).rc, 0, "a merged dependency passes");
  assert.equal(run({ ...SPEC, dependsOn: [9] }, [], api).rc, 3, "an unreadable dependency is cannot-judge");
  assert.deepEqual(lintBrief(renderBrief({ ...SPEC, dependsOn: [1], rows: ["a"] })).length ?? 0, lintBrief(renderBrief(SPEC)).length ?? 0, "the new lines lint clean");
});

test("B3: ready-sweep parses a body's dependsOn line and lists the unit WAITING, not LAUNCHABLE", () => {
  assert.deepEqual(dependsOnIn("x\ndependsOn: #13437, #13438\n- **Depends on:** #12 and #13\nnot depends on #99 mid-line"), [13437, 13438, 12, 13]);
  assert.deepEqual(dependsOnIn("no deps"), []);
  assert.deepEqual(openDeps([1, 2], new Set([2])), [2]);
  const issues = [
    { number: 10, title: "waits", body: "dependsOn: #500", labels: ["ready"] },
    { number: 11, title: "free", body: "dependsOn: #501", labels: ["ready"] },
    { number: 12, title: "plain", body: "", labels: ["ready"] },
  ];
  const r = sweep({ issues, prs: [{ number: 500, body: "" }], landed: 3 }, { exists: () => false, lines: () => 0 });
  assert.deepEqual(r.launchable.map((u) => u.number), [11, 12]);
  assert.deepEqual(r.waiting.map((u) => [u.number, u.waitOn]), [[10, [500]]]);
  assert.equal(r.counts.waiting, 1);
  assert.ok(render(r).includes("WAITING #10 on #500 (dependsOn: launch once closed or merged, or brief.mjs render --no-wait) — waits"));
});

// Retro #13753 R1: 4 of 10 perf workers capped before ship at `soft 200k/200k (start 100k+100k)`. A brief counts its
// working room: the fitted STOP AT less the launch (the measured first turn plus each SKILL.md the brief loads).
const RCTX = { autocompactK: 224, marginK: 20, rowK: 25, charsPerToken: 4, firstTurnK: { worker: 100, sentinel: 100 }, caps: { worker: "start+100k", sentinel: "140k", orchestrator: null }, launchSkills: { worker: ["steward"] } };
const RREAD = (p) => (p.endsWith("/steward/SKILL.md") ? "x".repeat(24000) : p.endsWith("/agent-config/SKILL.md") ? "x".repeat(8000) : (() => { throw new Error("no"); })());
const RSPEC = {
  kind: "ISSUE", number: 6400, role: "worker", ask: "fix all", askAt: "2026-12-18 01:27Z", task: "the tip alarm", scope: "ONE PR",
  owned: ["tools/ci/tip-alarm.mjs"], forbidden: ["tools/ci/merge-gate.mjs"], stopAt: "start+100k", model: "inherited", tip: { state: "green", sha: "c1e4f9590000" },
};

test("R1: the launch is the first turn plus the role's skills and the spec's, each SKILL.md at charsPerToken", () => {
  assert.equal(skillK("steward", RCTX, RREAD), 6);
  assert.equal(skillK("nope", RCTX, RREAD), 0, "an unreadable skill costs nothing");
  assert.equal(skillK("steward", { ...RCTX, charsPerToken: undefined }, RREAD), 0, "no ratio: not counted");
  const L = launchK({ ...RSPEC, skills: ["agent-config", "steward"] }, RCTX, RREAD);
  assert.deepEqual(L.skills.map((x) => x.name), ["steward", "agent-config"], "the role's skill first, no duplicate");
  assert.equal(L.skillsK, 8);
  assert.equal(L.launchK, 108);
});

test("R1: the room is the fitted STOP AT less the launch, in rows of rowK; none for a role that compacts in place", () => {
  const r = roomK({ ...RSPEC, skills: ["agent-config"] }, RCTX, RREAD);
  assert.equal(r.budgetK, 200);
  assert.equal(r.roomK, 92);
  assert.equal(r.rows, 3);
  assert.equal(roomLine(r).split("; read a red")[0], "ROOM: ~92k of work before STOP AT (start+100k ≈ 200k less the launch ~108k = first turn 100k + skills 8k (steward, agent-config)), ~3 Plan rows at 25k");
  assert.equal(roomK({ capRole: "orchestrator", role: "orchestrator" }, RCTX, RREAD), null);
  assert.equal(roomLine(null), null);
  assert.equal(roomK({ capRole: "sentinel", role: "PR sentinel", stopAt: "140k" }, RCTX, RREAD).roomK, 40);
});

test("R1: sizeSpec sizes rows against the room, so a skill-heavy launch fits fewer rows", () => {
  const rows = ["B1", "B2", "B3", "B4"];
  const bare = sizeSpec({ ...RSPEC, rows }, { ...RCTX, charsPerToken: undefined }, RREAD);
  assert.equal(bare.fits, 4, "no ratio: the old firstTurnK-only budget");
  const z = sizeSpec({ ...RSPEC, rows }, RCTX, RREAD);
  assert.equal(z.firstK, 106);
  assert.equal(z.fits, 3);
  assert.ok(z.over);
});

test("R1: the rendered brief carries a ROOM: line after STOP AT that the cap hook never reads as a cap", () => {
  const text = renderBrief(RSPEC);
  const lines = text.split("\n");
  const at = lines.findIndex((l) => STOP_AT_RE.test(l));
  assert.equal(lines[at + 1].split(" ~")[0], "ROOM:");
  // context-cap.py reads the FIRST `STOP AT:? [start+]<N>k`; the ROOM line's "STOP AT (" never matches before it.
  // With the compaction form live (D-#13441) the STOP AT line carries no k for that regex, so it matches nothing.
  const hook = [...text.matchAll(/STOP AT:?\s*(start\s*\+\s*)?(\d+)\s*k/gi)];
  assert.equal(hook.length, compactStopLive() ? 0 : 1);
  assert.deepEqual(lintBrief(text.split("\nLAUNCH:")[0], { now: Date.parse("2026-12-18T02:00:00Z") }), []);
});

test("R1: fleet-roles.json measures every role's launch, and `brief.mjs fit` prints launch and room per role", () => {
  const ctx = contextCaps();
  assert.ok(ctx.charsPerToken > 0);
  for (const r of Object.keys(ctx.caps)) assert.ok(Array.isArray(ctx.launchSkills[r]), `launchSkills.${r}`);
  const out = [];
  assert.equal(main(["fit"], { log: (l) => out.push(l) }), 0);
  assert.equal(out.length, Object.keys(ctx.caps).length);
  const w = out.find((l) => l.startsWith("= brief fit worker")).split(" · ");
  assert.equal(w[1], `STOP AT ${compactStopLive() ? `compaction 2 (fallback ${ctx.caps.worker})` : ctx.caps.worker} ≈ ${stopAtK(ctx.caps.worker, ctx.firstTurnK.worker)}k`);
  assert.equal(w.length, 4, "launch · cap · room · rows");
  assert.equal(out.find((l) => l.startsWith("= brief fit orchestrator")).split(" · ")[1], "no STOP AT (compacts in place)");
});

// Retro #13753 rows R2, R3, R6 are procedure: their proof is the text each reader loads (and, for R6, that the
// reader's own Bash hook lets it save the inline page).
const rdoc = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const flat = (p) => rdoc(p).replace(/\s+/g, " ");

test("R2: the orchestrator re-runs ONE canary before an infra re-run wave, and fans out only after it is green", () => {
  const t = flat(".claude/skills/dispatcher/references/ci-run-acts.md");
    assert.match(t, /re-run ONE run \(the oldest red\) and fan out to the rest only after its re-run is green/);
});

test("R3: on an infra red the worker sends one INFRA line and hands off with needs-owner, never parks", () => {
  const t = flat(".claude/skills/steward/SKILL.md");
  assert.match(t, /within 5 min send ONE `INFRA #<n> <run id> <cause>` line, then hand off: `gh-body\.mjs --release --pr <n> --why "infra red <run id>: re-run pending"`, add `needs-owner`/);
});

test("R1: workers read a red with ci-watch --failures-only, never sed/grep re-reads", () => {
  assert.match(flat(".claude/skills/steward/SKILL.md"), /never `sed`\/`grep` re-reads of a job log or a large test file/);
  const r = roomK({ ...RSPEC, skills: ["agent-config"] }, RCTX, RREAD);
  assert.match(roomLine(r), /ci-watch\.mjs --once --failures-only --tests/);
  assert.match(flat(".claude/skills/dispatcher/references/orchestrator-brief.md"), /ci-watch\.mjs --once --failures-only --tests/);
});

test("R6: the session-reader saves an inline page under scratch/pages/ before store add, and its hook allows it", () => {
  const t = flat(".claude/agents/session-reader.md");
  assert.match(t, /Before any `retro-stats\.mjs store add` or digest, write it verbatim/);
  const hook = (command) => spawnSync("python3", [".claude/hooks/readonly_bash.py"], {
    cwd: new URL("../../", import.meta.url), encoding: "utf8",
    input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, agent_id: "a1" }),
  }).status;
  assert.equal(hook("mkdir -p scratch/pages"), 0);
  assert.equal(hook("cat > scratch/pages/session_01AbCd-p1.json <<'PAGE'\n{\"data\":[]}\nPAGE"), 0, "the save the card names");
  assert.equal(hook("cat > ../outside-page.json <<'PAGE'\n{}\nPAGE"), 2, "a write outside scratch/ stays refused");
});

// #16676 m2: three checks on launches that cannot start yet.
const withFile = (rows, fn) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "brief-16676-")), f = path.join(dir, "sessions.json");
  fs.writeFileSync(f, JSON.stringify(rows));
  try { return fn(f); } finally { fs.rmSync(dir, { recursive: true }); }
};

test("#16676 m2: the intake check adds the batches live planners may still file", () => {
  const spec = { ...SPEC, kind: "TASK", slug: "plan-next", number: undefined, role: "planner", readOnly: true, owned: [] };
  const live = (slug, over = {}) => ({ id: `session_${slug}`, status_bucket: "working", tags: [`apex:task-${slug}`], ...over });
  const at = (open, rows, extra = [], s = spec) => withFile(rows, (f) => run(s, ["--sessions", f, ...extra],
    (p) => (p.startsWith("issues?labels=batch") ? { json: Array.from({ length: open }, (_, i) => ({ number: i, body: i < 2 ? "Planned by `plan-b` on tip" : "x" })) } : { error: p })));
  const two = [live("plan-a"), live("plan-b")];
  const no = at(22, two);
  assert.equal(no.rc, 2, no.out);
  assert.equal(no.out.split("\n").at(-1).split(" (D-059")[0], "= brief intake-paused — 22 open `batch` issues, and up to 8 more from 2 live planning session(s) (plan-a, plan-b)", "5 each, less the 2 plan-b filed");
  assert.equal(at(21, two).rc, 0, "29 in all goes");
  assert.equal(at(22, [live("plan-a", { status_bucket: "completed" }), live("plan-b"), live("hunt-c"), live("x", { tags: ["apex:issue-4"] }), live("fix-plan-builder"), live("planet-art")]).rc, 0, "a finished planner, a hunter, a worker and a slug that only contains plan add nothing");
  const capped = (slug, n) => live(slug, { tags: [`apex:task-${slug}`, `apex:cap-${n}`] });
  assert.equal(at(10, ["a", "c", "d", "e", "f", "g", "h"].map((x) => capped(`plan-${x}`, 2))).rc, 0, "a wave of 8 at cap 2 admits its last planner");
  assert.equal(at(25, [capped("plan-a", 0), live("plan-c", { status_bucket: "review_ready" })]).rc, 0, "cap 0 and an ended turn add nothing");
  assert.deepEqual(brief.launchArgs({ ...spec, intakeCap: 2 }, "t", "x\n\nLAUNCH: y").tags, ["apex:task-plan-next", "apex:cap-2"], "the launch carries the cap");
  const over = at(22, two, [], { ...spec, admitOverride: { words: "plan it, up to 4 batches", at: "2026-12-18T01:00:00Z" } });
  assert.equal(over.rc, 0, over.out);
  assert.equal(over.out.split("\n").filter((l) => l.startsWith("warning: 22 open batches, and up to 8 more")).length, 1);
});

test("#16676 m2: no CONTINUE PR launch is printed while the old owner's lease holds; the time it ends is", () => {
  const until = "2026-12-18T02:33:00Z", body = (owner) => "x\n```handoff\nnext: ship\nowner: " + owner + "\n```\n";
  const spec = { ...SPEC, kind: "CONTINUE PR", number: 8526, branch: "claude/x" };
  const at = (owner, argv = [], pr = {}) => {
    const out = [];
    const rc = main(["render", "--spec", "s.json", "--no-dup", "--no-hold", ...argv], { log: (l) => out.push(l), read: () => JSON.stringify(spec), now: () => NOW,
      api: () => ({ error: "none" }), listOpen: () => ({ json: [{ number: 8526, body: body(owner), ...pr }] }) });
    return { rc, out };
  };
  const held = at(`cloud:session_old until ${until}`);
  assert.equal(held.rc, 2, held.out.join("\n"));
  assert.equal(held.out.filter((l) => l.startsWith(`WAIT PR #8526 — cloud:session_old holds it until ${until}:`)).length, 1);
  assert.equal(held.out.some((l) => l.includes("CONTINUE PR 8526 for")), false, "no brief is printed");
  assert.equal(at(`cloud:session_old until ${until}`, ["--no-state"]).rc, 2, "--no-state does not skip the check");
  assert.equal(at(`cloud:session_old until ${until}`, ["--no-wait"]).rc, 0);
  assert.equal(at("cloud:session_old until 2026-12-18T01:59:00Z").rc, 0, "a lapsed lease");
  assert.equal(at(`released cloud:session_old until ${until}`).rc, 0, "a released one");
  for (const host of ["codex", "cursor", "grok"]) assert.equal(at(`${host}:t1 until ${until}`).rc, 0, `a ${host} lease is --adopt's to judge`);
  assert.ok(held.out.at(-1).includes(until), "orch-launch prep keeps only the verdict line");
  assert.equal(at(`cloud:session_old until ${until}`, [], { labels: [{ name: "land" }] }).rc, 0, "a landing PR is re-owned on its red, not by time");
  withFile([{ id: "cse_old", session_status: "SESSION_STATUS_ARCHIVED" }], (f) => assert.equal(at(`cloud:session_old until ${until}`, ["--sessions", f]).rc, 0, "an archived owner holds nothing"));
});

test("#16676 m2: an OWNED file that does not exist is named, unless the spec or the issue body marks it new", () => {
  const gone = ["js/track", "no-such-props.js"].join("/"), made = ["tests/unit", "no-such.test.mjs"].join("/"), dir = ["js", "no-such-dir", ""].join("/");
  const owned = [...SPEC.owned, gone, made];
  const no = run({ ...SPEC, owned });
  assert.equal(no.rc, 1);
  assert.equal(no.out.split("\n")[0].split(": fix the path")[0], `spec: owned names 2 file(s) that do not exist (${gone}, ${made})`);
  assert.equal(run({ ...SPEC, owned, new: [gone, made] }).rc, 0);
  assert.equal(run({ ...SPEC, owned: [...SPEC.owned, dir, "docs/changelog.d/<n>.md", ["docs/changelog.d", "1.md"].join("/")] }).rc, 0, "a directory, a placeholder and the PR's own fragment are not judged");
  const spec = (text) => {
    const out = [];
    const body = `- Fix it.\n\n**Done when:** a unit test fails first.\n\nFiles (OWNED): \`tools/ci/tip-alarm.mjs\`, ${text}`;
    assert.equal(main(["spec", "--issue", "9700"], { log: (l) => out.push(l), now: () => NOW, readDoneTip: () => null,
      api: () => ({ json: { number: 9700, title: "t", state: "open", body, labels: ["ready"] } }) }), 0, out.join("\n"));
    return JSON.parse(out.filter((l) => !l.startsWith("note:")).join("\n")).new;
  };
  assert.deepEqual(spec(`one new \`${made}\``), [made]);
  assert.deepEqual(spec(`\`${made}\` (new)`), [made]);
  assert.deepEqual(spec(`new \`${gone}\`, \`${made}\``), [gone, made]);
  assert.deepEqual(spec(`one new test file \`${made}\``), [made]);
  for (const t of [`add a new test for \`${made}\``, `a new line in \`${made}\``, `no new \`${made}\``, `\`${made}\` (not new)`, `\`${made}\` (create nothing here)`])
    assert.equal(spec(t), undefined, `${t}: does not mark the path new`);
  assert.equal(run({ ...SPEC, owned: [...SPEC.owned, ["tools/ci", "nope"].join("/")] }).rc, 1, "a file with no extension is judged too");
  assert.equal(spec(`\`${made}\``), undefined, "unmarked: render refuses it");
});

test("#16676 m2: OWNED gains the docs that a test pins to an owned file", () => {
  const src = "tools/ci/tip-alarm.mjs", doc = ["docs", "pinned.md"].join("/"), other = ["docs", "other.md"].join("/"), cfg = ".claude/agents/worker.md";
  const tests = [{ file: "a", text: `read("${src}"); read("${doc}"); read('../../${other}'); read("AGENTS.md"); read("${cfg}")` }, { file: "b", text: `read("${other}")` }];
  const read = (p) => (p === other ? "says nothing" : `see ${src}`);
  assert.deepEqual(brief.pinnedDocs({ owned: [src] }, tests, 12, {}, read), [doc], "named by the test and naming the file; never AGENTS.md or a config path");
  assert.deepEqual(brief.pinnedDocs({ owned: [src, doc] }, tests, 12, {}, read), []);
  const line = (s) => renderBrief(s).split("\n").find((l) => l.startsWith("OWNED:"));
  const own = line({ ...SPEC, owned: ["tools/ci/brief.mjs"] });
  assert.ok(own.includes(".claude/skills/dispatcher/references/orchestrator-brief.md"), own);
  assert.ok(own.endsWith("(with the tests that name an owned file and the docs they pin)"), own);
});

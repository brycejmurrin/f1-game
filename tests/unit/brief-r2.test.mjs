// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
// brief.mjs, friction retro round 2 (the agent-friction-2026-12-08-r2 note on draft PR #9422, rows 3, 12, 16 and R1-6): the WRITES
// and SHIP lines, a carve's OWNED widening and its "No ratchet raise" refusal, the live tip read, and AGENTS.md's
// headroom. No network: the tip run and the Board are stand-ins; every check is an exact equality.
import test from "node:test";
import assert from "node:assert/strict";
import { renderBrief, lintBrief, splitLaunch, specProblems, main, WRITE_PROBE_LINE, SHIP_LINE, isCarve, carveTests, carveOwned, ownedTests,
  carveRatchetProblem, liveTip, withLiveTip, agentsHeadroom, HEADROOM_RE, handoverList, HANDOVER_FILE, GUARD_LINE, sharedPaths } from "../../tools/ci/brief.mjs";
import { parseLaunch } from "../../tools/ci/orch-launch.mjs";
import { parseSentinelBlock } from "../../tools/ci/pr-line.mjs";

const SPEC = {
  kind: "ISSUE", number: 9001, role: "worker", task: "fix the thing", scope: "one PR", owned: ["tools/ci/brief.mjs"],
  stopAt: "start+150k", tip: { state: "green", sha: "c1e4f959aaaa" }, env: "worker", model: "inherited",
};
// Fixture paths are built from prefixes so the docs-integrity path scan does not read them as real files.
const J = "js/ui/", T = "tests/unit/", RD = "tests/data/ratchets.d/";
const lines = (t) => splitLaunch(t).brief.split("\n");
const lineOf = (t, head) => lines(t).find((l) => l.startsWith(head)) || "";

test("row 3: every brief probes one write first; a worker brief ships its own PR, a read-only TASK does not", () => {
  const worker = renderBrief(SPEC);
  assert.ok(lines(worker).includes(WRITE_PROBE_LINE));
  assert.ok(lines(worker).includes(SHIP_LINE));
  const survey = renderBrief({ ...SPEC, kind: "TASK", number: undefined, slug: "hunt-x", owned: [], readOnly: true, role: "hunter" });
  assert.ok(lines(survey).includes(WRITE_PROBE_LINE));
  assert.ok(!lines(survey).includes(SHIP_LINE));
  assert.deepEqual(lintBrief(splitLaunch(worker).brief), []);
});

test("R1-6: a carve's OWNED gains its branch's ratchet fragment and the tests naming a moved file", () => {
  const tests = [
    { file: `${T}hud.test.mjs`, text: "read('js/ui/hud.js')" },
    { file: `${T}hud-vm.test.mjs`, text: "load hud.js in the VM" },
    { file: `${T}other.test.mjs`, text: "nothing here" },
  ];
  const carve = { ...SPEC, role: "gardener carve", owned: [`${J}hud.js`, `${J}hud-gauges.js`], branch: "claude/carve-hud" };
  assert.equal(isCarve(carve), true);
  assert.equal(isCarve({ ...carve, carve: false }), false);
  assert.equal(isCarve(SPEC), false);
  assert.deepEqual(carveTests(carve.owned, tests), [`${T}hud.test.mjs`, `${T}hud-vm.test.mjs`]);
  assert.deepEqual(carveOwned(carve, tests), [`${RD}claude--carve-hud.json`, `${T}hud.test.mjs`, `${T}hud-vm.test.mjs`]);
  assert.deepEqual(carveOwned({ ...carve, branch: undefined }, [], 12), ["tests/data/ratchets.d/<your branch, / as -->.json"]);
  const many = Array.from({ length: 14 }, (_, i) => ({ file: `tests/unit/t${i}.test.mjs`, text: "hud.js" }));
  assert.equal(carveOwned(carve, many, 12).at(-1), "(+2 more tests naming an owned file)");
  const out = renderBrief(carve);
  const owned = lineOf(out, "OWNED:").split(", ");
  assert.deepEqual(owned.slice(0, 3), [`OWNED: ${J}hud.js`, `${J}hud-gauges.js`, `${RD}claude--carve-hud.json`]);
  assert.equal(owned.at(-1).endsWith(" (a carve: its ratchet fragment and the tests that name a moved file and the docs they pin)"), true, owned.at(-1));
  const DOC = "docs/", CI = "tools/ci/";
  // Retro R10 A8: a plain PR worker's OWNED gains the tests that name an owned file by path (not a carve's fragment).
  const plain = lineOf(renderBrief(SPEC), "OWNED:");
  assert.ok(plain.startsWith("OWNED: tools/ci/brief.mjs, ") && plain.includes("tests/unit/brief.test.mjs"), plain);
  assert.ok(plain.includes("tests/unit/brief-r2.test.mjs") && plain.endsWith(" (with the tests that name an owned file and the docs they pin)"), plain);
  assert.ok(!plain.includes("ratchets.d"), "no carve fragment on a plain worker");
  assert.equal(lineOf(renderBrief({ ...SPEC, owned: [`${DOC}X.md`] }), "OWNED:"), `OWNED: ${DOC}X.md`, "prose names no test");
  const X = `${CI}x.mjs`;
  const fx = [{ file: `${T}a.test.mjs`, text: `import "../../${X}"` }, { file: `${T}b.test.mjs`, text: "x.mjs" }];
  assert.deepEqual(ownedTests({ owned: [X] }, fx), [`${T}a.test.mjs`], "by path, not basename");
});

test("R1-6: a carve that adds a js/ file may not assert a bare \"No ratchet raise\"", () => {
  const exists = (p) => p === `${J}hud.js`;
  const carve = { ...SPEC, task: "carve hud gauges", owned: [`${J}hud.js`, `${J}hud-gauges.js`], humanSteps: ["No ratchet raise"] };
  assert.equal(carveRatchetProblem(carve, exists), `a carve that adds ${J}hud-gauges.js asserts "No ratchet raise": a new js/ file is eager until the manifest says lazy; name its eagerCodeBytes booking in the branch fragment (or say it loads lazy)`);
  assert.equal(carveRatchetProblem({ ...carve, humanSteps: ["No ratchet raise: eagerCodeBytes booked in the fragment"] }, exists), null);
  assert.equal(carveRatchetProblem({ ...carve, scope: "the new file loads lazy" }, exists), null);
  assert.equal(carveRatchetProblem({ ...carve, owned: [`${J}hud.js`] }, exists), null, "no new file");
  assert.equal(carveRatchetProblem({ ...carve, task: "fix hud" }, exists), null, "not a carve");
});

test("row 12: the live pages.yml run replaces the spec's tip and a difference is a warning", () => {
  assert.equal(liveTip(null), null);
  assert.equal(liveTip({ status: "in_progress" }), null);
  const red = liveTip({ id: 77, status: "completed", conclusion: "failure", head_sha: "abcdef1234567" });
  assert.deepEqual(red, { state: "red", sha: "abcdef1234567", run: 77, why: "pages.yml run 77 failure" });
  const r = withLiveTip(SPEC, red);
  assert.deepEqual(r.spec.tip, { state: "red", sha: "abcdef1234567", note: "live pages.yml run 77 failure: a DEPLOY-RED fix lands first; work on, and sync onto the tip once it does" });
  assert.equal(r.warn, "the spec's tip (green c1e4f959) differs from the live tip (red abcdef12, pages.yml run 77 failure): TIP printed live");
  const same = withLiveTip(SPEC, liveTip({ id: 78, status: "completed", conclusion: "success", head_sha: "c1e4f959aaaa" }));
  assert.equal(same.warn, null);
  assert.deepEqual(same.spec.tip, { state: "green", sha: "c1e4f959aaaa" });
  assert.deepEqual(lintBrief(splitLaunch(renderBrief(r.spec)).brief), [], "a live red tip still lints (it carries a note)");
});

test("row 12: render reads the tip after the Board; --no-tip, --no-hold or an unreadable Board keep the spec's", () => {
  const run = (argv, { readHold = () => null, readTip = () => ({ id: 9, status: "completed", conclusion: "failure", head_sha: "deadbeef00" }) } = {}) => {
    const out = [];
    const rc = main(["render", "--spec", "s.json", "--no-dup", ...argv], { log: (l) => out.push(l), read: () => JSON.stringify(SPEC), readHold, readTip });
    return [rc, out.join("\n")];
  };
  let [rc, out] = run([]);
  assert.equal(rc, 0, out);
  assert.equal(lineOf(out.slice(out.indexOf("This message")), "TIP:"), "TIP: red at deadbeef — live pages.yml run 9 failure: a DEPLOY-RED fix lands first; work on, and sync onto the tip once it does");
  assert.equal(lineOf(out, "warning:"), "warning: the spec's tip (green c1e4f959) differs from the live tip (red deadbeef, pages.yml run 9 failure): TIP printed live");
  for (const opts of [[["--no-tip"]], [["--no-hold"]], [[], { readHold: () => { throw new Error("offline"); } }]]) {
    [rc, out] = run(...opts);
    assert.equal(lineOf(out.slice(out.indexOf("This message")), "TIP:"), "TIP: green at c1e4f959", JSON.stringify(opts[0]));
  }
  [rc, out] = run([], { readTip: () => ({ status: "in_progress" }) });
  assert.equal(lineOf(out, "warning:"), "warning: live tip unread (pages.yml run still running): TIP printed from the spec");
});

test("row 16: AGENTS.md in OWNED needs its byte-cap headroom, in the spec and in a hand-written brief", () => {
  const h = agentsHeadroom();
  assert.ok(Number.isInteger(h), "the budget file and AGENTS.md read");
  const own = { ...SPEC, owned: ["AGENTS.md", "tools/ci/brief.mjs"] };
  const p = specProblems(own);
  assert.equal(p.length, 1, p.join("; "));
  assert.equal(p[0], `owned lists AGENTS.md: state its byte-cap headroom as agentsHeadroom (now ${h} B under agentsMdBytes, tests/data/agent-config-budgets.json); a clause that does not fit is found only at the end of a full floor`);
  assert.deepEqual(specProblems({ ...own, agentsHeadroom: h }), []);
  const out = renderBrief({ ...own, agentsHeadroom: 45 });
  assert.equal(lineOf(out, "AGENTS.md HEADROOM:"), "AGENTS.md HEADROOM: 45 B under the byte cap (agentsMdBytes); slim what you replace, never raise it");
  const brief = splitLaunch(out).brief;
  assert.deepEqual(lintBrief(brief), []);
  const bare = brief.split("\n").filter((l) => !HEADROOM_RE.test(l)).join("\n");
  assert.deepEqual(lintBrief(bare), [`AGENTS.md HEADROOM: <bytes> (OWNED lists AGENTS.md; ${h} B left now under agentsMdBytes)`]);
  assert.deepEqual(lintBrief(bare.replace("OWNED: AGENTS.md, ", "OWNED: js/track/AGENTS.md, ")), [], "a nested AGENTS.md is not the root cap");
});

// brief.mjs domain-skill routing (#13081 A-R12): 1 of 29 PR workers loaded a domain skill, because the SKILLS: line
// named only what the issue body spelled. OWNED paths now route to the domain skill.
import { DOMAIN_SKILL_ROUTES, domainSkills, withDomainSkills, domainSkillWarning, skillNames } from "../../tools/ci/brief.mjs";

test("every route target is a skill directory", () => {
  const have = new Set(skillNames());
  for (const [, k] of DOMAIN_SKILL_ROUTES) assert.ok(have.has(k), `${k} is not under .claude/skills`);
});

test("OWNED paths route to their domain skills, most-owned first, at most two; narrow prefixes win", () => {
  assert.deepEqual(domainSkills(["js/circuits/scenery/monza.js", "js/circuits/monza.js"]), ["scenery-dress", "new-track"]);
  assert.deepEqual(domainSkills(["js/physics/ai-drive.js"]), ["ai-racecraft"]);
  assert.deepEqual(domainSkills(["js/ui/a11y-opts.js", "js/ui/appearance-opts.js", "css/hud.css", "sw.js", "js/audio/engine.js"]), ["ui-menu-a11y", "css-play"]);
  assert.deepEqual(domainSkills(["tools/ci/brief.mjs", "docs/DECISIONS.md"]), []);
});

test("withDomainSkills appends to a PR worker's skills only; render warns when they are missing", () => {
  const s = { kind: "ISSUE", number: 1, owned: ["js/audio/engine.js"], skills: ["steward"] };
  const r = withDomainSkills(s);
  assert.deepEqual(r.spec.skills, ["steward", "audio-debug"]);
  assert.deepEqual(r.added, ["audio-debug"]);
  assert.deepEqual(withDomainSkills(r.spec).added, [], "idempotent");
  assert.equal(domainSkillWarning(s), 'owned routes to skill `audio-debug` (DOMAIN_SKILL_ROUTES), not on skills: add ["audio-debug"] so the SKILLS: line names it');
  assert.equal(domainSkillWarning(r.spec), null);
  assert.deepEqual(withDomainSkills({ ...s, kind: "TASK", slug: "x" }).added, [], "a TASK edits by its own brief");
  assert.deepEqual(withDomainSkills({ ...s, readOnly: true }).added, []);
});

// brief.mjs handover (#13081 A-R9, #13080 B-R6): a rotating sentinel's subscription list is the newest #1780
// ```sentinel block minus the poll-only PRs, written as watch.txt lines.
const FENCE = "```";
const block = (watch) => `${FENCE}sentinel\nsession: session_S\nat: 2026-12-17T09:00Z\nwatch: ${watch}\n${FENCE}`;

test("handoverList drops poll-only PRs and keeps numeric order and sha8", () => {
  const s = parseSentinelBlock(block("#12000@aaaaaaaa #11958@bbbbbbbb #12001@cccccccc"));
  const h = handoverList(s, ["#11958"]);
  assert.deepEqual(h.entries, [[12000, "aaaaaaaa"], [12001, "cccccccc"]]);
  assert.deepEqual(h.skipped, [11958]);
  assert.equal(h.text, "#12000 aaaaaaaa\n#12001 cccccccc\n");
});

test("handoverList of an empty block is an empty file", () => {
  const h = handoverList(parseSentinelBlock(block("none")));
  assert.deepEqual(h.entries, []);
  assert.equal(h.text, "");
});

test("main handover writes the list to the default file and names the skipped PRs", () => {
  const writes = {}, out = [];
  const api = (p) => (p === "issues/1780"
    ? { json: { comments: 2 } }
    : { json: [{ user: { login: "brycejmurrin" }, body: block("#12000@aaaaaaaa #11958@bbbbbbbb") }, { user: { login: "brycejmurrin" }, body: "no block" }] });
  const code = main(["handover", "--poll-only", "11958"], { api, log: (x) => out.push(x), write: (f, t) => { writes[f] = t; } });
  assert.equal(code, 0);
  assert.equal(writes[HANDOVER_FILE], "#12000 aaaaaaaa\n");
  assert.equal(out[0], "= brief handover 1 PR(s) → scratch/sentinel/handover.txt (the session_S block at 2026-12-17T09:00Z); poll-only, never subscribed: #11958");
});

test("main handover: no block is cannot-judge (exit 3), a bad --poll-only is usage (exit 2)", () => {
  const out = [];
  const none = (p) => (p === "issues/1780" ? { json: { comments: 1 } } : { json: [{ user: { login: "brycejmurrin" }, body: "x" }] });
  assert.equal(main(["handover"], { api: none, log: (x) => out.push(x), write: () => assert.fail("no write") }), 3);
  assert.equal(main(["handover", "--poll-only", "abc"], { api: none, log: () => {}, write: () => assert.fail("no write") }), 2);
});

test("C-R6 (D-084): an editing worker brief carries the GUARD PATHS route; a read-only TASK does not", () => {
  assert.ok(lines(renderBrief(SPEC)).includes(GUARD_LINE));
  const survey = renderBrief({ ...SPEC, kind: "TASK", number: undefined, slug: "hunt-x", owned: [], readOnly: true, role: "hunter" });
  assert.ok(!lines(survey).includes(GUARD_LINE));
});

// #16727 m2: #16706 and #16707 were launched 13 s apart, shared five files, and neither launch said so.
const CI = "tools/ci/", D = "docs/", CL = "docs/changelog.d/", A = `${CI}a.mjs`, B = `${CI}b.mjs`;
const launchWith = ({ owned = [A, B], kind = "ISSUE", number = 9001, pulls = [], files = {}, batches = [], flags = [] } = {}) => {
  const out = [];
  const api = (p) => {
    const f = /^pulls\/(\d+)\/files\?/.exec(p);
    if (f) return files[f[1]] instanceof Error ? { error: files[f[1]].message } : { json: (files[f[1]] || []).map((filename) => ({ filename })) };
    if (p.startsWith("issues?labels=batch,claimed&state=open")) return batches instanceof Error ? { error: batches.message } : { json: batches };
    if (p.startsWith("issues/9001/comments") || p.startsWith("pulls?state=closed")) return { json: [] };
    return p === "issues/9001" ? { json: { number: 9001, labels: [], created_at: "2026-12-08T00:00:00Z" } } : { error: `unexpected ${p}` };
  };
  const rc = main(["render", "--spec", "s.json", "--no-hold", "--no-tip", "--no-wait", "--no-state", ...flags], {
    log: (x) => out.push(x), read: () => JSON.stringify({ ...SPEC, kind, number, owned, new: owned, ask: "fix it", askAt: "2026-12-08 01:00Z" }),
    listOpen: () => (pulls instanceof Error ? { error: pulls.message } : { json: pulls }), api, now: () => Date.parse("2026-12-09T00:00:00Z"), env: {} });
  return { rc, shared: out.filter((l) => /shared/.test(l) && l.startsWith("warning: ")), text: out.join("\n") };
};
const draft = (number, o = {}) => ({ number, draft: true, body: "", ...o });

test("#16727 m2: render warns once, naming the shared paths and the draft PR or claimed batch, and still launches", () => {
  const r = launchWith({
    pulls: [draft(16706), draft(16708), { number: 16709, draft: false, body: "" }],
    files: { 16706: [A, `${D}x.md`], 16708: [`${D}y.md`], 16709: [A] },
    batches: [{ number: 16707, body: `Files (OWNED): \`${B}\`, \`${D}z.md\`.` }, { number: 9001, body: `Files (OWNED): \`${A}\`.` }],
  });
  assert.equal(r.rc, 0, r.text);
  assert.deepEqual(r.shared, [`warning: shared OWNED files: also in PR #16706, issue #16707 — PR #16706 (${A}); issue #16707 (${B})`]);
  assert.equal(splitLaunch(r.text).launch.startsWith("LAUNCH:"), true, "the brief still prints");
  assert.deepEqual(launchWith({ pulls: [draft(16706)], files: { 16706: [A] }, flags: ["--no-dup"] }).shared, [], "--no-dup skips it");
});

test("#16727 m2: only fragment directories in common, or nothing, prints no warning", () => {
  const frag = [`${RD}claude--x.json`, `${CL}x.md`];
  const r = launchWith({ owned: [A, RD, CL], pulls: [draft(16706)], files: { 16706: [...frag, B] }, batches: [{ number: 16707, body: `Files (OWNED): \`${RD}\` (own fragment), \`docs/changelog.d/\`.` }] });
  assert.equal(r.rc, 0, r.text);
  assert.deepEqual(r.shared, []);
  assert.deepEqual(launchWith({ owned: [RD], pulls: new Error("HTTP 502"), flags: [] }).shared, [], "nothing to compare, nothing read");
});

test("#16727 m2: a failed read says unread, keeps what was found, and never refuses the launch", () => {
  const r = launchWith({ pulls: [draft(16706), draft(16708)], files: { 16706: [A], 16708: new Error("HTTP 502") }, batches: new Error("HTTP 403") });
  assert.equal(r.rc, 0, r.text);
  const claims = "claimed batches (issues?labels=batch,claimed&state=open&per_page=100&page=1: HTTP 403)";
  assert.deepEqual(r.shared, [`warning: shared OWNED files: unread PR #16708 files, claimed batches; also in PR #16706 — PR #16706 (${A}); PR #16708 files (pulls/16708/files?per_page=100&page=1: HTTP 502); ${claims}`]);
  const many = Array.from({ length: 9 }, (_, i) => `${CI}a-long-enough-file-name-${i}.mjs`);
  const long = launchWith({ owned: many, pulls: [draft(16706), draft(16708)], files: { 16706: many, 16708: many }, batches: new Error("HTTP 403") });
  const kept = parseLaunch(long.text).notes.find((n) => n.text.startsWith("shared OWNED files")).text;
  assert.equal(kept.split(" — ")[0], "shared OWNED files: unread claimed batches; also in PR #16706, PR #16708", "orch-launch prep's 200-character cut keeps every name");
  const none = launchWith({ batches: new Error("HTTP 403") });
  assert.equal(none.rc, 0, none.text);
  assert.deepEqual(none.shared, [`warning: shared OWNED files: unread claimed batches — ${claims}`]);
});

test("#16727 m2: a CONTINUE PR never warns about its own PR or the issue that PR closes", () => {
  const r = launchWith({ kind: "CONTINUE PR", number: 16706, pulls: [draft(16706, { body: "Closes #16707" })], files: { 16706: [A] }, batches: [{ number: 16707, body: `Files (OWNED): \`${A}\`.` }] });
  assert.equal(r.rc, 0, r.text);
  assert.deepEqual(r.shared, []);
});

test("#16727 m2: sharedPaths matches a directory or glob against a file either way, and prints the narrower path", () => {
  const isDir = (p) => p === "tools/ci";
  assert.deepEqual(sharedPaths(["tools/ci/"], [A, `${D}x.md`], isDir), [A]);
  assert.deepEqual(sharedPaths([`./${A}`], ["tools/ci"], isDir), [A]);
  assert.deepEqual(sharedPaths(["tools/ci/*.mjs"], [B, A, A], isDir), [A, B]);
  assert.deepEqual(sharedPaths([A], [B], isDir), []);
});

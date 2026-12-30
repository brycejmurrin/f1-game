// agent-scope-hooks — the per-agent scope hooks under tools/hooks/ (wired from the
// `hooks:` frontmatter of the agent cards, plan §4.6) and the two Write/Edit and
// MCP guards they sit beside: readonly-bash.sh, surveyor-scope.sh,
// scratch-md-only.sh, protect-files.py, mcp-browser-guard.sh, github-mcp-guard.sh.
// Every row RUNS the hook on a sample payload and pins the exit code; the
// frontmatter of each card is checked to wire the hook it claims. The tail pins the
// agent recipes the docs and the js-debugger skill hand out (#10265).
//
// Run: node --test tests/unit/agent-scope-hooks.test.mjs   (< 10 s)
import "../helpers/git-fixture-env.mjs";
import { test, after } from "node:test";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { ROOT } from "../helpers/root.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { DIAGNOSTIC_JOB_KINDS, diagnosticPlan } from "../../tools/perf/diagnostics.mjs";
import { apexJobUsesBrowser } from "../../tools/mcp/apex-job-browser-policy.mjs";

const AGENTS = path.join(ROOT, ".claude/agents");
// cwd: the hooks judge a relative path from the process directory, so a run from another checkout must not move it (#15525).
const sh = (rel, payload, env = {}, args = []) => spawnSync("bash", [path.join(ROOT, rel), ...args], { cwd: ROOT,
  input: typeof payload === "string" ? payload : JSON.stringify(payload), encoding: "utf8", env: { ...cleanEnv(), CLAUDE_PROJECT_DIR: ROOT, ...env } });
const bashCmd = (command) => ({ tool_name: "Bash", tool_input: { command } });
const edit = (file) => ({ tool_name: "Edit", tool_input: { file_path: path.join(ROOT, file), old_string: "a", new_string: "b" } });
const frontmatter = (text) => /^---\n([\s\S]*?)\n---/.exec(text)?.[1] || "";

test("readonly-bash.sh is an allowlist of reads: write shapes, unknown programs and writes outside scratch/artifacts are refused", () => {
  const refuse = ["echo x > js/core/log.js", "echo x >& js/core/log.js", "ls 2>&1 >&js/x", "echo x >> docs/PHYSICS.md", "cat a | tee b", "sed -i s/a/b/ js/core/log.js", "perl -pi -e s/a/b/ x", "mv a b", "cp a b",
    "rm -rf scratch/x", "git add .", "git commit -m x", "git push", "git checkout -- x", "git worktree add x", "git stash", "git reset --hard",
    "node -e \"require('fs').writeFileSync('a','b')\"", "python3 -c \"open('a','w').write('x')\"", "npm run gen", "node tools/gen/gen-shell.mjs", "npm install",
    "ls && echo x > y", "git -C . commit -m x",
    // spellings the old denylist let through
    "touch js/core/log.js", "mkdir js/newdir", "git branch feature", "git branch -D x", "dd if=/dev/zero of=js/x bs=1 count=1", "find . -name x -delete",
    "find . -exec rm {} ;", "curl -o js/core/log.js https://example.com", "curl -X POST https://api.github.com/x", "gh pr edit 1 --add-label land", "gh pr merge 1",
    "gh api -X PATCH repos/a/b/pulls/1", "gh api repos/a/b/issues/1/labels -f labels[]=x", "wget https://example.com/x", "git tag v1", "git config user.name x",
    "ln -s a b", "chmod +x a", "install a b", "sort -o js/x a", "bash -c 'echo x > js/a'", "awk 'BEGIN{system(\"rm x\")}'", "git diff --output=js/x",
    "node tools/check/ratchets.mjs --update", "unknowncmd x", "echo 'unterminated",
    // a cloud agent's control verbs, `--account` before or after the verb (#15217)
    ...["launch --prompt x", "followup bc-1 --text x", "cancel bc-1", "archive bc-1", "delete bc-1", "--account a delete bc-1", "delete --account a bc-1"]
      .map((v) => `node tools/ci/cursor-agents.mjs ${v}`),
    // write shapes the 2026-11-18 agent-surface exercise found passing (code-hunter probe, #5690)
    "sed -n '1w /tmp/x' a", "sed 's/a/b/w /tmp/x' a", "sed -e 1e a", "yq -i .a=1 f.yml", "uniq a /tmp/b", "tree -o /tmp/x", "xxd -r a /tmp/o",
    "date -s now", "awk '{print > FILENAME}' a", "awk '{print | \"sh\"}' a", "curl -sSo /tmp/x https://e", "curl -XPOST https://e",
    "curl --request=POST https://e", "curl -sF a=b https://e", "curl -sdx https://e", "gh api -XPOST repos/x/y", "gh api --method=PATCH repos/x/y",
    "git symbolic-ref HEAD refs/heads/x", "git notes add -m x", "git reflog expire --all", "git reflog delete HEAD@{0}", "gh -R a/b pr merge 1",
    "git config --unset user.name"];
  const allow = ["ls -la", "git log --oneline -5 -- js/", "git show HEAD:js/core/log.js", "grep -rn foo js/", "node --test tests/unit/ratchets.test.mjs", "cat a 2>&1",
    "ls >/dev/null 2>&1", "git log --format='%H -> %s'", "git diff HEAD~1", "wc -l js/core/log.js", "node tools/ci/verify-change.mjs --fast --json",
    "echo x 2>/dev/null", "git worktree list", "git blame js/core/log.js", "node tools/check/bloat-scan.mjs --json js/track/",
    "echo x >& scratch/n.md", "ls >&2 2>&1 3>&-", "echo x > scratch/review/notes.md", "mkdir -p artifacts/report", "grep -n x js/core/log.js | tee artifacts/hits.txt", "git branch -a", "git branch --show-current",
    "gh pr view 5 --json title", "gh run list --limit 5", "gh api repos/a/b/pulls/1", "curl -sS https://example.com", "find . -name '*.js' | head",
    "export APEX_SUBAGENT=1\nnode tools/ci/pick-tests.mjs", "cd js && grep -rn Tracks .", "git fetch origin main", "git config --get remote.origin.url",
    "echo 'git commit -m x > y' | wc -c", "cat <<'EOF' | wc -l\nrm -rf /\nEOF", "jq . package.json", "for f in a b; do cat $f; done",
    // reads it refused (same exercise)
    "sed -n 1,5p web/index.html", "sed 's/foo/w/' a", "uniq -c a", "tree -L 2", "xxd a", "awk '{print $1}' a", "curl -sSL -H 'X-d: o' https://e",
    "git symbolic-ref HEAD", "git notes list", "git reflog", "wget -qO- https://e", "wget -qO - https://e", "gh -R a/b pr view 1",
    "gh --repo a/b pr view 1", "git config user.name", "node --check js/core/log.js", "yq . f.yml",
    ...["list --limit 5", "status bc-1", "--account a list", "transcript bc-1 --grep delete"].map((v) => `node tools/ci/cursor-agents.mjs ${v}`)];
  for (const c of refuse) { const r = sh("tools/hooks/readonly-bash.sh", bashCmd(c)); assert.equal(r.status, 2, `must refuse: ${c}\n${r.stderr}`); assert.match(r.stderr, /read-only reporter|fail closed/); }
  for (const c of allow) { const r = sh("tools/hooks/readonly-bash.sh", bashCmd(c)); assert.equal(r.status, 0, `must allow: ${c}\n${r.stderr}`); }
  assert.equal(sh("tools/hooks/readonly-bash.sh", "junk").status, 2, "fail closed");
  assert.equal(sh("tools/hooks/readonly-bash.sh", { tool_input: {} }).status, 0, "empty command");
  // ONE exception per agent: verify-agent's ephemeral worktree, by env or by argument, matched in full
  const EXC = String.raw`git worktree (add --detach|remove) scratch/verify-base-[\w.-]+( [\w./~^-]+)?`;
  assert.equal(sh("tools/hooks/readonly-bash.sh", bashCmd("git worktree add --detach scratch/verify-base-abc1234-7 origin/x"), { READONLY_BASH_ALLOW: EXC }).status, 0);
  assert.equal(sh("tools/hooks/readonly-bash.sh", bashCmd("git worktree remove scratch/verify-base-abc1234-7"), {}, [EXC]).status, 0);
  assert.equal(sh("tools/hooks/readonly-bash.sh", bashCmd("git worktree add --detach scratch/other x"), {}, [EXC]).status, 2, "outside the exception");
  assert.equal(sh("tools/hooks/readonly-bash.sh", bashCmd("git worktree remove scratch/verify-base-x; git push"), {}, [EXC]).status, 2, "the exception matches the whole command");
});

test("surveyor-scope.sh: the circuit pair, scratch/ and artifacts/ only; scratch-md-only.sh: scratch/**.md only", () => {
  for (const f of ["js/circuits/monza.js", "js/circuits/scenery/monza.js", "scratch/x/notes.md", "artifacts/x.json"])
    assert.equal(sh("tools/hooks/surveyor-scope.sh", edit(f)).status, 0, `surveyor may write ${f}`);
  for (const f of ["js/track/tracks.js", "js/core/log.js", "tests/data/ratchets.json", "index.html", "docs/tracks/monza.md", "version.json"]) {
    const r = sh("tools/hooks/surveyor-scope.sh", edit(f)); assert.equal(r.status, 2, `surveyor must not write ${f}`); assert.match(r.stderr, /track-surveyor writes only/);
  }
  assert.equal(sh("tools/hooks/surveyor-scope.sh", { tool_name: "Write", tool_input: { file_path: "/tmp/outside.js", content: "" } }).status, 2, "outside any repo");
  assert.equal(sh("tools/hooks/surveyor-scope.sh", "junk").status, 2, "fail closed");
  assert.equal(sh("tools/hooks/scratch-md-only.sh", edit("scratch/review/x.md")).status, 0);
  for (const f of ["scratch/x.json", "js/core/log.js", "docs/PHYSICS.md", "artifacts/a.md", ".claude/agents/README.md"]) {
    const r = sh("tools/hooks/scratch-md-only.sh", edit(f)); assert.equal(r.status, 2, `reviewer must not write ${f}`); assert.match(r.stderr, /surface-reviewer writes only its report/);
  }
  assert.equal(sh("tools/hooks/scratch-md-only.sh", "junk").status, 2, "fail closed");
});

// Pinned on c3f7fa75 before hook-path.py took the shared payload/realpath/rev-parse block.
// Each hook still owns its regex and its BLOCKED text; the resolver owns the path.
const SCRATCH_CLOSED = "BLOCKED: scratch-md-only could not read the hook payload (fail closed).\n";
const SURVEYOR_CLOSED = "BLOCKED: surveyor-scope could not read the hook payload (fail closed).\n";
const scratchBlocked = (shown) =>
  `BLOCKED: ${shown}: surface-reviewer writes only its report, scratch/**.md (.claude/agents/surface-reviewer.md). Put the finding in the report instead.\n`;
const surveyorBlocked = (shown) =>
  `BLOCKED: ${shown}: track-surveyor writes only js/circuits/<id>.js, js/circuits/scenery/<id>.js, scratch/ and artifacts/ (.claude/agents/track-surveyor.md). Report the change for the parent instead.\n`;

test("write-scope hooks: allowed, forbidden, fail-closed, empty, symlink-by-target, outside a repo", () => {
  const linkDir = path.join(ROOT, "scratch", "scope-hook-pin");
  fs.mkdirSync(linkDir, { recursive: true });
  const mdLink = path.join(linkDir, "looks-allowed.md");
  const jsLink = path.join(linkDir, "looks-allowed.js");
  for (const p of [mdLink, jsLink]) { try { fs.unlinkSync(p); } catch { /* absent */ } }
  fs.symlinkSync(path.join(ROOT, "js/core/log.js"), mdLink);
  fs.symlinkSync(path.join(ROOT, "js/core/log.js"), jsLink);
  const outside = "/tmp/outside.js";
  try {
    const scratch = "tools/hooks/scratch-md-only.sh";
    assert.equal(sh(scratch, edit("scratch/review/x.md")).status, 0, "allowed");
    assert.equal(sh(scratch, { tool_name: "NotebookEdit", tool_input: { notebook_path: path.join(ROOT, "scratch/review/x.md") } }).status, 0, "notebook path allowed");
    const forbidden = sh(scratch, edit("js/core/log.js"));
    assert.equal(forbidden.status, 2);
    assert.equal(forbidden.stderr, scratchBlocked("js/core/log.js"));
    const junk = sh(scratch, "junk");
    assert.equal(junk.status, 2);
    assert.equal(junk.stderr, SCRATCH_CLOSED);
    const badShape = sh(scratch, { tool_name: "Edit", tool_input: { file_path: 1 } });
    assert.equal(badShape.status, 2);
    assert.equal(badShape.stderr, SCRATCH_CLOSED);
    assert.equal(sh(scratch, { tool_name: "Edit", tool_input: { file_path: "" } }).status, 0, "empty path");
    assert.equal(sh(scratch, { tool_name: "Edit", tool_input: {} }).status, 0, "missing path");
    const viaLink = sh(scratch, { tool_name: "Write", tool_input: { file_path: mdLink, content: "" } });
    assert.equal(viaLink.status, 2, "symlink judged by its target");
    assert.equal(viaLink.stderr, scratchBlocked("js/core/log.js"));
    const out = sh(scratch, { tool_name: "Write", tool_input: { file_path: outside, content: "" } });
    assert.equal(out.status, 2, "outside any repo");
    assert.equal(out.stderr, scratchBlocked(outside));

    const surveyor = "tools/hooks/surveyor-scope.sh";
    for (const f of ["js/circuits/monza.js", "js/circuits/scenery/monza.js", "scratch/x/notes.md", "artifacts/x.json"])
      assert.equal(sh(surveyor, edit(f)).status, 0, `allowed ${f}`);
    const no = sh(surveyor, edit("js/track/tracks.js"));
    assert.equal(no.status, 2);
    assert.equal(no.stderr, surveyorBlocked("js/track/tracks.js"));
    const sjunk = sh(surveyor, "junk");
    assert.equal(sjunk.status, 2);
    assert.equal(sjunk.stderr, SURVEYOR_CLOSED);
    assert.equal(sh(surveyor, { tool_name: "Edit", tool_input: { file_path: "" } }).status, 0, "empty path");
    const sLink = sh(surveyor, { tool_name: "Write", tool_input: { file_path: jsLink, content: "" } });
    assert.equal(sLink.status, 2, "symlink judged by its target");
    assert.equal(sLink.stderr, surveyorBlocked("js/core/log.js"));
    const sOut = sh(surveyor, { tool_name: "Write", tool_input: { file_path: outside, content: "" } });
    assert.equal(sOut.status, 2, "outside any repo");
    assert.equal(sOut.stderr, surveyorBlocked(outside));
  } finally {
    fs.rmSync(linkDir, { recursive: true, force: true });
  }
});

test("every reporter card wires readonly-bash.sh on Bash; the two writers wire their scope hook on Write|Edit", () => {
  const readers = ["Explore", "deploy-research", "verify-agent", "prior-art-scout", "finding-verifier", "physics-contract-auditor", "ci-red-triage", "code-hunter", "surface-reviewer", "pr-reviewer", "gardener"];
  for (const id of readers) {
    const fm = frontmatter(fs.readFileSync(path.join(AGENTS, `${id}.md`), "utf8"));
    assert.match(fm, /^hooks:\n  PreToolUse:\n    - matcher: "Bash"\n      hooks:\n        - type: command\n          command: "[^"\n]*tools\/hooks\/readonly-bash\.sh/m, `${id}: hooks: PreToolUse Bash → readonly-bash.sh`);
    assert.doesNotMatch(fm, /^(readonly|is_background|memory):/m, `${id}: no undocumented or retired keys`);
    if (id !== "surface-reviewer") assert.doesNotMatch(fm, /^tools:.*\b(Write|Edit|NotebookEdit)\b/m, `${id}: no write tool`);
    else assert.match(fm, /^tools:.*\bWrite\b/m, "surface-reviewer has Write for its report (scratch-md-only.sh scopes it)");
    if (id !== "verify-agent") assert.doesNotMatch(fm, /READONLY_BASH_ALLOW/, `${id}: no exception`);
  }
  const verify = frontmatter(fs.readFileSync(path.join(AGENTS, "verify-agent.md"), "utf8"));
  assert.match(verify, /READONLY_BASH_ALLOW=.*verify-base/, "verify-agent's one exception is its ephemeral worktree");
  const surveyor = frontmatter(fs.readFileSync(path.join(AGENTS, "track-surveyor.md"), "utf8"));
  assert.match(surveyor, /matcher: "Write\|Edit\|MultiEdit\|NotebookEdit"\n      hooks:\n        - type: command\n          command: "[^"\n]*tools\/hooks\/surveyor-scope\.sh/, "track-surveyor wires surveyor-scope.sh");
  const reviewer = frontmatter(fs.readFileSync(path.join(AGENTS, "surface-reviewer.md"), "utf8"));
  assert.match(reviewer, /matcher: "Write\|Edit\|MultiEdit\|NotebookEdit"\n      hooks:\n        - type: command\n          command: "[^"\n]*tools\/hooks\/scratch-md-only\.sh/, "surface-reviewer wires scratch-md-only.sh");
  // the hook paths resolve and are executable
  for (const rel of ["tools/hooks/readonly-bash.sh", "tools/hooks/surveyor-scope.sh", "tools/hooks/scratch-md-only.sh"])
    assert.ok(fs.statSync(path.join(ROOT, rel)).mode & 0o111, `${rel} executable`);
  // the retired protect-files agent scopes are gone
  const pf = fs.readFileSync(path.join(ROOT, ".claude/hooks/protect-files.py"), "utf8");
  for (const gone of ["READONLY_AGENTS", "SURVEYOR_OK", "REPORTER_OK", "live_playwright_in", "shellparse", "ratchet_raise"]) assert.ok(!pf.includes(gone), `protect-files.py still has ${gone}`);
});

// #15217: a card's own frontmatter hooks did not fire in two spawns (#15009), so the hooks settings.json wires run the
// same scripts, keyed on the payload's agent_type.
const BASH_GUARD = ".claude/hooks/bash-guard.sh", EDIT_GUARD = ".claude/hooks/protect-files.sh";
const card = (agent_type) => ({ agent_id: "a1", agent_type });
const MARK = "export APEX_SUBAGENT=1\n";

test("agent_rules.py CARDS equals the scope hooks in the cards' frontmatter", () => {
  const r = spawnSync("python3", ["-c", "import json, sys; sys.path.insert(0, sys.argv[1]); from agent_rules import CARDS; print(json.dumps(CARDS))",
    path.join(ROOT, ".claude/hooks")], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const want = {};
  for (const f of fs.readdirSync(AGENTS).filter((x) => x.endsWith(".md") && x !== "README.md")) {
    const fm = frontmatter(fs.readFileSync(path.join(AGENTS, f), "utf8"));
    for (const entry of fm.split(/^ +- matcher: /m).slice(1)) {
      // the whole entry: one matcher, one command hook, nothing after it
      const [, matcher, quoted] = /^"([^"\n]+)"\n +hooks:\n +- type: command\n +command: (".*")\s*$/.exec(entry) || [];
      assert.ok(quoted, `${f}: a hook entry this test cannot read:\n${entry}`);
      const kind = { Bash: "Bash", "Write|Edit|MultiEdit|NotebookEdit": "Write" }[matcher];
      const cmd = /^(?:READONLY_BASH_ALLOW='([^']*)' )?\$CLAUDE_PROJECT_DIR\/tools\/hooks\/([\w-]+\.sh)$/.exec(JSON.parse(quoted));
      assert.ok(kind && cmd, `${f}: ${matcher} → ${quoted} is not a row agent_rules.py can hold`);
      (want[/^name: (\S+)$/m.exec(fm)[1]] ??= {})[kind] = [cmd[2], cmd[1] || ""];
    }
  }
  assert.deepEqual(JSON.parse(r.stdout), want);
});

test("bash-guard.sh holds a read-only card to readonly-bash.sh by agent_type; every other caller is judged as before", () => {
  const run = (command, who = {}, env = {}) => sh(BASH_GUARD, { ...bashCmd(command), ...who }, env);
  for (const t of ["Explore", "ci-red-triage", "code-hunter", "deploy-research", "finding-verifier", "gardener", "physics-contract-auditor", "pr-reviewer",
    "prior-art-scout", "sentinel-pass", "session-reader", "shepherd-pass", "surface-reviewer", "verify-agent"]) {
    const no = run("rm x", card(t));
    assert.equal(no.status, 2, `${t}: rm is refused`);
    assert.equal(no.stderr.split(" (")[0], "BLOCKED: `rm` is not on the read-only list — this agent is a read-only reporter", t);
    const yes = run("git log --oneline -3", card(t));
    assert.equal(yes.status, 0, `${t}: a read passes\n${yes.stderr}`);
  }
  assert.equal(run("echo x > js/core/log.js", card("code-hunter")).status, 2, "a redirect into the tree");
  assert.equal(run("echo x > scratch/review/notes.md", card("surface-reviewer")).status, 0, "its own report");
  assert.equal(run(`${MARK}node tools/ci/cursor-agents.mjs delete bc-1`, card("code-hunter")).status, 2, "a cloud agent's delete");
  assert.equal(run(`${MARK}node tools/ci/cursor-agents.mjs list`, card("code-hunter")).status, 0, "a cloud agent list");
  // verify-agent's one exception is its own: no other card has it, and an inherited env does not lend it
  const wt = "git worktree add --detach scratch/verify-base-abc1234-7 origin/x";
  assert.equal(run(wt, card("verify-agent")).status, 0, "verify-agent's worktree");
  assert.equal(run(MARK + wt, card("verify-agent")).status, 0, "the exception also matches after the marker line (#15525)");
  assert.equal(run(`${MARK}${wt}; git push`, card("verify-agent")).status, 2, "after the marker it still matches the whole command");
  for (const t of [";reboot", "a&&reboot", "$(reboot)"])
    assert.equal(run(`git worktree add --detach scratch/verify-base-abc1234-7 ${t}`, card("verify-agent")).status, 2, `the ref slot holds a ref only: ${t}`);
  assert.equal(run(MARK + wt, card("code-hunter")).status, 2, "the marker lends no exception");
  assert.equal(run(wt, card("code-hunter"), { READONLY_BASH_ALLOW: ".*" }).status, 2, "the exception is not inherited");
  assert.equal(run("rm x", { agent_type: "code-hunter" }).status, 2, "a session run as the card (--agent)");
  for (const who of [{}, { agent_id: "a1" }, ...["worker", "general-purpose", "claude", "conflict-resolver", "track-surveyor", "toString"].map(card)])
    for (const c of ["rm x", "echo x > js/core/log.js", "git commit -m x"]) {
      const r = run(c, who);
      assert.equal(r.status, 0, `${JSON.stringify(who)}: ${c}\n${r.stderr}`);
    }
});

test("a read-only card in a linked worktree runs that tree's tools/ and writes only its scratch/ and artifacts/ (#15217)", () => {
  const box = fs.realpathSync(mkTmpDir("ro-worktree-"));
  const main = path.join(box, "main"), wt = path.join(main, "scratch/wt-1"), clone = path.join(main, "scratch/clone");
  for (const d of ["tools/ci", "js/core", ".claude/hooks"]) fs.mkdirSync(path.join(main, d), { recursive: true });
  for (const f of ["tools/ci/pick-tests.mjs", "js/core/log.js"]) fs.writeFileSync(path.join(main, f), "");
  fs.copyFileSync(path.join(ROOT, ".claude/hooks/shellparse.py"), path.join(main, ".claude/hooks/shellparse.py"));
  const git = (...a) => { const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: main, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); };
  git("init", "-q"); git("add", "."); git("commit", "-qm", "x"); git("worktree", "add", "-q", "--detach", wt); git("init", "-q", clone);
  const say = (command, cwd, project = main) => spawnSync("bash", [path.join(ROOT, BASH_GUARD)], { cwd, encoding: "utf8",
    input: JSON.stringify({ ...bashCmd(MARK + command), cwd, ...card("pr-reviewer") }), env: { ...cleanEnv(), CLAUDE_PROJECT_DIR: project } }).status;
  const rows = [
    ["node tools/ci/pick-tests.mjs", wt, 0], [`node ${wt}/tools/ci/pick-tests.mjs`, main, 0], ["node tools/ci/pick-tests.mjs", main, 0],
    ["node js/core/log.js", wt, 2], [`node ${box}/tools/ci/pick-tests.mjs`, main, 2],
    ["echo x > js/core/log.js", wt, 2], [`echo x > ${wt}/js/core/log.js`, main, 2], ["echo x > scratch/wt-1/js/core/log.js", main, 2],
    ["echo x > scratch/r.md", wt, 0], ["echo x > artifacts/r.md", main, 0], ["echo x > scratch/clone/r.md", main, 0],
    ["cd js && echo x > scratch/a.js", main, 2], ["(cd scratch); echo x > js/core/log.js", main, 2], ["cd scratch/wt-1 && echo x > js/core/log.js", main, 2],
    // a script is judged from the directory a `cd` moved to as well (#15525)
    ["cd scratch && node tools/ci/pick-tests.mjs", main, 2], ["cd scratch/wt-1 && node tools/ci/pick-tests.mjs", main, 0],
    ["cd js && cd .. && node tools/ci/pick-tests.mjs", main, 0], ["cd scratch/clone && node tools/ci/pick-tests.mjs", main, 2],
    // the cd may not last (a subshell), so a control verb is refused from either directory
    ["(cd tools); node tools/ci/cursor-agents.mjs launch x", main, 2], ["(cd tools); node tools/ci/cursor-agents.mjs list", main, 0],
    ["cd scratch/wt-1 && echo x > scratch/r.md", main, 0], [`echo x > ${box}/scratch/r.md`, main, 2],
  ];
  assert.deepEqual(rows.map(([c, d]) => `${path.basename(d)}: ${c} -> ${say(c, d)}`), rows.map(([c, d, n]) => `${path.basename(d)}: ${c} -> ${n}`));
  assert.deepEqual([say("node tools/ci/pick-tests.mjs", wt, wt), say("echo x > js/core/log.js", wt, wt), say("echo x > ../r.md", wt, wt)], [0, 2, 2], "a session whose project IS the worktree");
});

test("protect-files.sh holds surface-reviewer and track-surveyor to their write scope by agent_type; others are judged as before", () => {
  const run = (file, who = {}, tool_name = "Write") => sh(EDIT_GUARD,
    { tool_name, tool_input: { [tool_name === "NotebookEdit" ? "notebook_path" : "file_path"]: path.resolve(ROOT, file), content: "x" }, ...who });
  for (const tool of ["Write", "Edit", "MultiEdit", "NotebookEdit"]) {
    const no = run("js/core/log.js", card("surface-reviewer"), tool);
    assert.equal(no.status, 2, `surface-reviewer ${tool}`);
    assert.equal(no.stderr.split(" (")[0], "BLOCKED: js/core/log.js: surface-reviewer writes only its report, scratch/**.md");
  }
  assert.equal(run("/tmp/outside.md", card("surface-reviewer")).status, 2, "outside the repo");
  assert.equal(run("scratch/review/x.md", card("surface-reviewer")).status, 0, "its report");
  assert.equal(run("js/track/tracks.js", card("track-surveyor")).stderr.split(" only ")[0], "BLOCKED: js/track/tracks.js: track-surveyor writes");
  assert.equal(run("js/circuits/monza.js", card("track-surveyor")).status, 0, "its circuit");
  for (const who of [{}, { agent_id: "a1" }, card("worker"), card("general-purpose"), card("conflict-resolver")])
    for (const f of ["js/core/log.js", "/tmp/outside.md"]) assert.equal(run(f, who).status, 0, `${JSON.stringify(who)} ${f}`);
});

test("a broken agent_rules.py or scope script refuses the typed call only: an untyped session keeps its Bash and edits", () => {
  const box = fs.mkdtempSync(path.join(ROOT, "artifacts", "agent-rules-"));
  try {
    fs.cpSync(path.join(ROOT, ".claude/hooks"), path.join(box, ".claude/hooks"), { recursive: true });
    const run = (hook, who) => spawnSync("bash", [path.join(box, hook)], { encoding: "utf8", env: { ...cleanEnv(), CLAUDE_PROJECT_DIR: box },
      input: JSON.stringify({ tool_input: { command: "ls", file_path: path.join(ROOT, "js/core/log.js") }, ...who }) }).status;
    const both = (who) => [run(BASH_GUARD, who), run(EDIT_GUARD, who)];
    // no tools/hooks/ in the box: the scope script is missing
    assert.deepEqual([both({}), both(card("worker")), both(card("surface-reviewer"))], [[0, 0], [0, 0], [2, 2]]);
    fs.writeFileSync(path.join(box, ".claude/hooks/agent_rules.py"), "raise RuntimeError('broken')\n");
    assert.deepEqual([both({}), both({ agent_id: "a1" }), both(card("surface-reviewer"))], [[0, 0], [0, 0], [2, 2]]);
  } finally { fs.rmSync(box, { recursive: true, force: true }); }
});

test("protect-files.py: generated files (derived list), generated blocks, package.json test scripts, the worktree contract, guards and the hatch", () => {
  const pf = (payload) => spawnSync("python3", [path.join(ROOT, ".claude/hooks/protect-files.py")], { input: JSON.stringify(payload), encoding: "utf8" });
  for (const f of ["version.json", "js/roster.js", "tools/README.md", "CHANGELOG.md", "docs/agent-index.json", "tests/data/impact-map.json",
    "tests/data/ratchets.json", "tools/shot/scenery-locations.json", "js/track/circuit-meta.js", "cockpit-view.html", ".cursor/rules/claude-config.mdc",
    "locales/en.json", "locales/manifest.json", "docs/AGENT-HOOKS.md", "docs/agent-output/catalog.json"]) {
    const r = pf(edit(f)); assert.equal(r.status, 2, `${f} is generated\n${r.stderr}`);
    const said = `BLOCKED: ${f} is GENERATED — `; assert.equal(r.stderr.slice(0, said.length), said, "the refusal names the file");
    assert.doesNotMatch(r.stderr, /allow-protected/, `${f} generated deny must keep the generator sentence and not name the hatch`);
  }
  assert.equal(pf({ tool_name: "Write", tool_input: { file_path: path.join(ROOT, "tests/data/ratchets.d", "cursor--x.json"), content: "{}" } }).status, 2, "a ratchet fragment is tool-written");
  assert.equal(pf({ tool_name: "NotebookEdit", tool_input: { notebook_path: path.join(ROOT, "version.json"), new_source: "x" } }).status, 2, "NotebookEdit-shaped input");
  for (const f of ["docs/PHYSICS.md", "js/core/log.js", "tests/groups.json", "css/loading.css", ".cursor/rules/apex-shared.mdc"]) assert.equal(pf(edit(f)).status, 0, `${f} is authored`);
  // a generated doc block: prose outside it is authored, the block is not
  const doc = path.join(ROOT, "docs/DEBUG-HOOKS.md");
  const text = fs.readFileSync(doc, "utf8");
  const inBlock = text.slice(text.indexOf("<!-- GENERATED: hooks-table -->"), text.indexOf("<!-- /GENERATED -->")).split("\n")[3];
  assert.ok(inBlock && text.indexOf(inBlock) === text.lastIndexOf(inBlock), "fixture: a unique line inside the generated block");
  assert.equal(pf({ tool_name: "Edit", tool_input: { file_path: doc, old_string: inBlock, new_string: inBlock + " x" } }).status, 2, "a generated doc block");
  const prose = text.split("\n").find((l) => l.length > 40 && text.indexOf(l) < text.indexOf("<!-- GENERATED") && text.indexOf(l) === text.lastIndexOf(l));
  assert.equal(pf({ tool_name: "Edit", tool_input: { file_path: doc, old_string: prose, new_string: prose + " x" } }).status, 0, "prose outside the block");
  // index.html: a hand edit outside the @gen-shell blocks passes in the MAIN checkout, a block edit never does
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const tag = html.match(/<script [^>]*src=["']?js\/[^"'>\s]+[^>]*><\/script>/)?.[0];
  assert.ok(tag, "fixture: a script tag inside the gen-shell block");
  const blockEdit = pf({ tool_name: "Edit", tool_input: { file_path: path.join(ROOT, "index.html"), old_string: tag, new_string: "" } });
  assert.equal(blockEdit.status, 2);
  assert.equal(blockEdit.stderr, "BLOCKED: index.html: the edit touches a generated block (between @gen-… / GENERATED markers). gen-shell.mjs and the doc generators write those from their sources; edit the SOURCE and run `npm run gen`.\n");
  const pkg = path.join(ROOT, "package.json");
  const mangled = JSON.parse(fs.readFileSync(pkg, "utf8")); mangled.scripts["test:guards"] = "echo nope";
  const w = pf({ tool_name: "Write", tool_input: { file_path: pkg, content: JSON.stringify(mangled, null, 2) } });
  assert.equal(w.status, 2); assert.match(w.stderr, /test:\* scripts are GENERATED|shared-contract/);
  // a linked worktree never edits a shared-contract file (matched by repo-relative path); the main checkout may
  const linked = fs.statSync(path.join(ROOT, ".git")).isFile();
  const shared = pf(edit("tools/manifest.cjs"));
  if (linked) { assert.equal(shared.status, 2); assert.match(shared.stderr, /shared-contract file/); } else assert.equal(shared.status, 0);
  if (fs.existsSync(path.join(ROOT, "desktop/package.json"))) assert.equal(pf(edit("desktop/package.json")).status, 0, "a basename twin is not the shared file");
  // a subagent never writes a guard or a hatch; the main session may
  for (const f of [".claude/allow-protected", ".claude/allow-context-cap", ".claude/hooks/bash-guard.py", ".claude/settings.json", ".githooks/pre-commit",
    "tools/hooks/readonly-bash.sh", ".mcp.json", ".cursor/hooks.json", ".codex/hooks/shell-guard.sh"]) {
    const r = pf({ tool_name: "Write", tool_input: { file_path: path.join(ROOT, f), content: "" }, agent_id: "a1" });
    assert.equal(r.status, 2, `subagent must not write ${f}`);
    assert.equal(r.stderr, `BLOCKED: ${f} is a guard (a .claude/allow-* hatch, a hook, settings, .githooks, tools/hooks, .mcp.json or a host's hook config): a subagent never writes one (AGENTS.md rule 10). Report the change for the parent.\n`);
  }
  assert.equal(pf({ tool_name: "Write", tool_input: { file_path: path.join(ROOT, ".claude/allow-protected"), content: "" } }).status, 0, "the main session creates its hatch");
  // #5849: a MAIN session's guard edit goes through the hatch too (no silent in-place hook edit after a refusal)
  for (const f of [".claude/hooks/github-mcp-guard.sh", ".claude/settings.json", ".claude/settings.local.json", ".claude/allow-context-cap", ".githooks/pre-commit", "tools/hooks/readonly-bash.sh", ".mcp.json"]) {
    const r = pf({ tool_name: "Write", tool_input: { file_path: path.join(ROOT, f), content: "" } });
    assert.equal(r.status, 2, `main session must not write ${f} without the hatch`);
    assert.equal(r.stderr, `BLOCKED: ${f} is a guard (a hook, settings, a .claude/allow-* hatch, .githooks, tools/hooks, .mcp.json or a host's hook config) — `
      + "a main session edits one only for an assigned change, which ships in a PR with Bryce's own config-ok; editing a guard to lift a refusal is the same act as retrying it. "
      + `If this edit was explicitly assigned, the MAIN session runs: touch ${path.join(ROOT, ".claude/allow-protected")} , retries, and removes it after.\n`);
  }
  for (const f of [".claude/rules/claude-config.md", ".claude/skills/steward/SKILL.md", ".claude/agents/worker.md"]) assert.equal(pf(edit(f)).status, 0, `${f} is not a guard`);
  assert.equal(pf({ tool_name: "Bash", tool_input: { command: "echo x > version.json" } }).status, 0, "Bash is bash-guard's business");
  const junk = spawnSync("python3", [path.join(ROOT, ".claude/hooks/protect-files.py")], { input: "junk", encoding: "utf8" });
  assert.equal(junk.status, 2, "fail closed");
  const settings = JSON.parse(fs.readFileSync(path.join(ROOT, ".claude/settings.json"), "utf8"));
  const groups = settings.hooks.PreToolUse.filter((g) => g.hooks.some((h) => h.command.includes("protect-files.sh")));
  assert.equal(groups.length, 1, "protect-files runs on the edit tools only");
  for (const t of ["Write", "Edit", "NotebookEdit"]) assert.ok(new RegExp(`^(${groups[0].matcher})$`).test(t), `matcher selects ${t}`);
});

test("protect-files.py: the hatch lifts the rules for the MAIN session only, and says so on every guarded call; an unloadable list refuses", () => {
  // A throwaway copy of the inputs the hook reads, so the hatch never exists in the real checkout.
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "pf-hatch-"));
  try {
    spawnSync("git", ["init", "-q", dir]);
    for (const rel of ["tools/lib/generated-paths.mjs", "tools/gen/targets.mjs", "tools/gen/gen-shell.mjs", "tools/gen/gen-cursor-rules.mjs"]) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.copyFileSync(path.join(ROOT, rel), path.join(dir, rel));
    }
    const gens = fs.readFileSync(path.join(ROOT, "tools/gen/targets.mjs"), "utf8").match(/GENERATORS = \[([\s\S]*?)\]/)[1].match(/"([^"]+)"/g).map((x) => x.slice(1, -1));
    for (const g of gens) { const rel = path.join("tools/gen", g); fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.copyFileSync(path.join(ROOT, rel), path.join(dir, rel)); }
    fs.writeFileSync(path.join(dir, "version.json"), "{}\n");
    const pf = (extra = {}) => spawnSync("python3", [path.join(ROOT, ".claude/hooks/protect-files.py")],
      { input: JSON.stringify({ tool_name: "Edit", tool_input: { file_path: path.join(dir, "version.json"), old_string: "{}", new_string: "[]" }, ...extra }), encoding: "utf8" });
    assert.equal(pf().status, 2, "no hatch: refused");
    fs.mkdirSync(path.join(dir, ".claude")); fs.writeFileSync(path.join(dir, ".claude/allow-protected"), "");
    const lifted = pf();
    assert.equal(lifted.status, 0, lifted.stderr);
    const tail = " Remove the file (rm .claude/allow-protected) as soon as the assigned edit is done.";
    assert.equal(JSON.parse(lifted.stdout).hookSpecificOutput.additionalContext,
      `protect-files: .claude/allow-protected is ACTIVE in ${dir} — it lifted: version.json is GENERATED.${tail}`);
    const other = spawnSync("python3", [path.join(ROOT, ".claude/hooks/protect-files.py")],
      { input: JSON.stringify({ tool_name: "Write", tool_input: { file_path: path.join(dir, "notes.md"), content: "x" } }), encoding: "utf8" });
    assert.equal(JSON.parse(other.stdout).hookSpecificOutput.additionalContext,
      `protect-files: .claude/allow-protected is ACTIVE in ${dir} — no rule applied to notes.md.${tail}`, "every guarded call announces the hatch");
    assert.equal(pf({ agent_id: "a1" }).status, 2, "the hatch never lifts a rule for a subagent");
    // #5849 both sides: under the hatch the main session's guard edit passes and is announced; a subagent's never does
    const guard = (extra = {}) => spawnSync("python3", [path.join(ROOT, ".claude/hooks/protect-files.py")],
      { input: JSON.stringify({ tool_name: "Write", tool_input: { file_path: path.join(dir, ".claude/settings.json"), content: "{}" }, ...extra }), encoding: "utf8" });
    const g = guard();
    assert.equal(g.status, 0, g.stderr);
    assert.equal(JSON.parse(g.stdout).hookSpecificOutput.additionalContext,
      `protect-files: .claude/allow-protected is ACTIVE in ${dir} — it lifted: .claude/settings.json is a guard (a hook, settings, a .claude/allow-* hatch, .githooks, tools/hooks, .mcp.json or a host's hook config).${tail}`);
    assert.equal(guard({ agent_id: "a1" }).status, 2, "the hatch never lifts the guard rule for a subagent");
    // A tree from before ON_DEMAND_PATHS (an older branch's worktree edited from a newer checkout) has no such list:
    // that is "no on-demand file", not an unreadable list, so the other rules still hold there (2026-11-11, #5427).
    const gpSrc = fs.readFileSync(path.join(ROOT, "tools/lib/generated-paths.mjs"), "utf8");
    fs.writeFileSync(path.join(dir, "tools/lib/generated-paths.mjs"), gpSrc.replace(/export const ON_DEMAND_PATHS = Object\.freeze\(\[[\s\S]*?\]\);/, ""));
    const older = pf({ agent_id: "a1" });
    assert.equal(older.status, 2, `an older tree still protects version.json\n${older.stderr}`);
    assert.equal(older.stderr.startsWith("BLOCKED: version.json is GENERATED — "), true, older.stderr);
    // Present but unresolvable fails closed and names the element (#5799), not the bare "not found".
    fs.writeFileSync(path.join(dir, "tools/lib/generated-paths.mjs"), gpSrc.replace(/export const ON_DEMAND_PATHS = Object\.freeze\(\[[\s\S]*?\]\);/, "export const ON_DEMAND_PATHS = Object.freeze([someVar]);"));
    assert.equal(pf({ agent_id: "a1" }).stderr, "BLOCKED: protect-files could not load the generated-file list (ValueError: tools/lib/generated-paths.mjs: ON_DEMAND_PATHS: cannot parse element 'someVar' (string literal or const name only; // and /* */ comments inside the array are not supported)), so it cannot tell whether version.json is generated and refuses the edit (fail closed). Report the hook error.\n");
    fs.writeFileSync(path.join(dir, "tools/lib/generated-paths.mjs"), "export const NOTHING = 1;\n");
    const broken = pf({ agent_id: "a1" });
    assert.equal(broken.status, 2);
    assert.equal(broken.stderr, "BLOCKED: protect-files could not load the generated-file list (ValueError: tools/lib/generated-paths.mjs: GENERATED_PATHS / BUILT_PATHS / ON_DEMAND_PATHS not found), so it cannot tell whether version.json is generated and refuses the edit (fail closed). Report the hook error.\n");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// #5799 row 1: a // comment inside GENERATORS used to collapse to the bare "GENERATORS not found".
test("protect-files.py: an unparsable GENERATORS element is named in the refusal (#5799)", () => {
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "pf-gens-"));
  try {
    spawnSync("git", ["init", "-q", dir]);
    for (const rel of ["tools/lib/generated-paths.mjs", "tools/gen/targets.mjs", "tools/gen/gen-shell.mjs", "tools/gen/gen-cursor-rules.mjs"]) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.copyFileSync(path.join(ROOT, rel), path.join(dir, rel));
    }
    const gens = fs.readFileSync(path.join(ROOT, "tools/gen/targets.mjs"), "utf8").match(/GENERATORS = \[([\s\S]*?)\]/)[1].match(/"([^"]+)"/g).map((x) => x.slice(1, -1));
    for (const g of gens) {
      const rel = path.join("tools/gen", g);
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.copyFileSync(path.join(ROOT, rel), path.join(dir, rel));
    }
    const targets = fs.readFileSync(path.join(dir, "tools/gen/targets.mjs"), "utf8");
    fs.writeFileSync(path.join(dir, "tools/gen/targets.mjs"), targets.replace(
      'export const GENERATORS = [\n  "./gen-tools-readme.mjs",',
      'export const GENERATORS = [\n  "./gen-tools-readme.mjs",\n  // comment that breaks js_strings,',
    ));
    fs.writeFileSync(path.join(dir, "version.json"), "{}\n");
    const r = spawnSync("python3", [path.join(ROOT, ".claude/hooks/protect-files.py")], {
      input: JSON.stringify({ tool_name: "Edit", tool_input: { file_path: path.join(dir, "version.json"), old_string: "{}", new_string: "[]" } }),
      encoding: "utf8",
    });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stderr, "BLOCKED: protect-files could not load the generated-file list (ValueError: tools/gen/targets.mjs: GENERATORS: cannot parse element '// comment that breaks js_strings' (string literal or const name only; // and /* */ comments inside the array are not supported)), so it cannot tell whether version.json is generated and refuses the edit (fail closed). Report the hook error.\n");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("mcp-browser-guard.sh: a subagent never drives a browser; the main session may; a live Playwright run in this checkout blocks it", async () => {
  // HERMETIC (#5799 row 2): the guard scopes its live-run check to the checkout it sits in, and a loaded floor runs
  // other unit files that start `run-playwright.mjs` / `playwright test` children in THIS checkout, so a guard run
  // from ROOT flipped "the main session may" to exit 2 once. Run a copy of the guard from a throwaway checkout that
  // nothing else uses; only this test's own fixtures live there.
  const box = fs.mkdtempSync(path.join(ROOT, "artifacts", "mbg-root-"));
  for (const rel of [".claude/hooks/mcp-browser-guard.sh", ".claude/hooks/mcp_browser_rules.py", "tools/mcp/apex-extras.mjs"]) {
    fs.mkdirSync(path.dirname(path.join(box, rel)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, rel), path.join(box, rel));
  }
  const mb = (payload) => spawnSync("bash", [path.join(box, ".claude/hooks/mcp-browser-guard.sh")], {
    input: typeof payload === "string" ? payload : JSON.stringify(payload), encoding: "utf8", env: { ...cleanEnv(), CLAUDE_PROJECT_DIR: box } });
  const { spawn } = await import("node:child_process");
  const live = (cwd, argv) => spawn(process.execPath, argv, { cwd, stdio: "ignore", detached: true });
  const shown = (pid) => { const t0 = Date.now(); while (Date.now() - t0 < 2000 && !fs.existsSync(`/proc/${pid}/cmdline`)) { /* spin until /proc shows it */ } };
  const reap = (child) => { try { process.kill(-child.pid, "SIGKILL"); } catch { /* gone */ } };
  try {
    for (const p of [{ tool_name: "mcp__playwright-official__browser_navigate", agent_id: "a1" }, { tool_name: "mcp__chrome-devtools__new_page", agent_id: "a1" },
      { tool_name: "mcp__apex-tools__apex_eval", agent_id: "a1", tool_input: { expr: "1" } }, { tool_name: "mcp__js-debugger__debugger_attach", agent_id: "a1" },
      { tool_name: "mcp__apex-tools__apex_job_start", agent_id: "a1", tool_input: { kind: "shot_survey" } }, { tool_name: "mcp__apex-tools__apex_job_start", agent_id: "a1", tool_input: { kind: "no_such_kind" } },
      { tool_name: "mcp__apex-tools__apex_job_start", agent_id: "a1", tool_input: { kind: "memory_census" } },
      { tool_name: "mcp__apex-tools__apex_agent", agent_id: "a1", tool_input: {} },
      { tool_name: "mcp__apex-tools__apex_capture_set", agent_id: "a1", tool_input: { cells: [] } },
      { tool_name: "mcp__apex-tools__apex_capture", agent_id: "a1", tool_input: { mode: "track_frame" } },
      { tool_name: "mcp__apex-tools__apex_shot", agent_id: "a1", tool_input: "not json" },
      { tool_name: "mcp__apex-tools__apex_debug_chrome", agent_id: "a1", tool_input: { action: "start" } }, { tool_name: "mcp__plugin_browser-use_browser-use__x", agent_id: "a1" },
      { tool_name: "mcp__browserstack__runBrowserLiveSession", agent_id: "a1" },
      // js-debugger calls that change the page or its probes: a forced GC, pause-on-exception, a logpoint clear
      { tool_name: "mcp__js-debugger__debugger_instances", agent_id: "a1", tool_input: { expression: "AudioNode" } },
      { tool_name: "mcp__js-debugger__debugger_exception_log", agent_id: "a1", tool_input: { action: "start" } },
      { tool_name: "mcp__js-debugger__debugger_exception_log", agent_id: "a1", tool_input: "not json" },
      { tool_name: "mcp__js-debugger__debugger_logpoint_read", agent_id: "a1", tool_input: { clear: true } }])
      assert.equal(mb(p).status, 2, JSON.stringify(p));
    for (const p of [{ tool_name: "mcp__playwright-official__browser_navigate" }, { tool_name: "mcp__js-debugger__debugger_state" },
      { tool_name: "mcp__apex-tools__apex_track_audit", agent_id: "a1" }, { tool_name: "mcp__apex-tools__apex_debug_chrome", agent_id: "a1", tool_input: { action: "status" } },
      { tool_name: "mcp__github__get_me", agent_id: "a1" }, { tool_name: "mcp__apex-tools__apex_eval", agent_id: "a1", tool_input: { expr: "1", vm: true } },
      { tool_name: "mcp__js-debugger__debugger_node_test", agent_id: "a1" }, { tool_name: "mcp__js-debugger__output_read", agent_id: "a1" },
      { tool_name: "mcp__js-debugger__debugger_wait", agent_id: "a1", tool_input: { operationId: 1 } },
      // read-backs: listing an endpoint launches nothing; reading hits or an exception log changes nothing
      { tool_name: "mcp__js-debugger__debugger_targets", agent_id: "a1", tool_input: {} },
      { tool_name: "mcp__js-debugger__debugger_collect_status", agent_id: "a1", tool_input: { collectionId: "c1" } },
      { tool_name: "mcp__js-debugger__debugger_exception_log", agent_id: "a1", tool_input: { action: "read" } },
      { tool_name: "mcp__js-debugger__debugger_logpoint_read", agent_id: "a1", tool_input: { limit: 5 } },
      { tool_name: "mcp__apex-tools__apex_capture_set", agent_id: "a1", tool_input: { dryRun: true } },
      ...["vm_lifecycle", "frame_fleet", "parts_sweep", "livery_contrast", "verify_all", "float_all", "graph_parity_all", "verify_change_fast"]
        .map((kind) => ({ tool_name: "mcp__apex-tools__apex_job_start", agent_id: "a1", tool_input: { kind } })),
      { tool_name: "mcp__apex-tools__apex_agent", agent_id: "a1", tool_input: { vm: true } },
      { tool_name: "mcp__apex-tools__apex_eval", agent_type: "reviewer", tool_input: { expr: "1" } },
      { tool_name: "mcp__chrome-devtools__new_page", transcript_path: "/p/subagents/agent-x.jsonl" }])
      assert.equal(mb(p).status, 0, JSON.stringify(p));
    assert.equal(mb("junk").status, 2, "fail closed");
    // browser-use from the main session asks debug-chrome.mjs `occupant` (exit 0 free, 3 held): a stub in the box
    // answers from occupant.txt. No answer at all (the script missing) is a refusal (fail closed).
    const bu = { tool_name: "mcp__plugin_browser-use_browser-use__browser_exec", tool_input: { code: "1" } };
    assert.equal(mb(bu).status, 2, "no occupancy judge: fail closed");
    fs.mkdirSync(path.join(box, "tools/mcp"), { recursive: true });
    fs.writeFileSync(path.join(box, "tools/mcp/debug-chrome.mjs"), `import fs from "node:fs";
const f = new URL("../../occupant.txt", import.meta.url);
if (process.argv[2] === "occupant" && fs.existsSync(f)) { console.log(fs.readFileSync(f, "utf8").trim()); process.exit(3); }
process.exit(process.argv[2] === "occupant" ? 0 : 1);
`);
    assert.equal(mb(bu).status, 0, "free box: browser-use may attach or launch");
    fs.writeFileSync(path.join(box, "occupant.txt"), "browser job j-1 is running (pid 42)");
    const held = mb(bu);
    assert.equal(held.status, 2);
    assert.equal(held.stderr, "BLOCKED: mcp__plugin_browser-use_browser-use__browser_exec would launch a second browser while browser job j-1 is running (pid 42). Wait for apex_job_status / the apex_* tool to finish (one browser at a time), then retry; to drive the shared debug Chromium, start it with apex_debug_chrome and browser-use attaches to it.\n");
    assert.equal(mb({ tool_name: "mcp__js-debugger__debugger_attach" }).status, 0, "the occupancy check is browser-use's alone");
    fs.rmSync(path.join(box, "occupant.txt"));
    // the settings matcher selects the browser tools and leaves the tree tools alone
    const settings = JSON.parse(fs.readFileSync(path.join(ROOT, ".claude/settings.json"), "utf8"));
    const g = settings.hooks.PreToolUse.find((x) => x.hooks.some((h) => h.command.includes("mcp-browser-guard.sh")));
    const re = new RegExp(g.matcher);
    for (const n of ["mcp__playwright-official__browser_navigate", "mcp__chrome-devtools__new_page", "mcp__js-debugger__debugger_attach", "mcp__apex-tools__apex_shot",
      "mcp__apex-tools__apex_job_start", "mcp__apex-tools__apex_capture", "mcp__apex-tools__apex_capture_set", "mcp__apex-tools__apex_debug_chrome", "mcp__plugin_browser-use_browser-use__x", "mcp__browserstack__runBrowserLiveSession"])
      assert.ok(re.test(n), `matcher must select ${n}`);
    for (const n of ["mcp__apex-tools__apex_track_audit", "mcp__apex-tools__apex_status", "mcp__github__get_me", "Bash"]) assert.ok(!re.test(n), `matcher must leave ${n} alone`);
    // the live-run check (the one safety rule that had no mechanism): a `playwright test` whose cwd is under THIS checkout
    // (a shell whose -c text merely mentions the runner is skipped by design — the self-match trap — so the fixture is `node …/playwright test`)
    // The guard compares git toplevels. A throwaway box under this repo is its own checkout only after git init;
    // otherwise git walks up to ROOT and a Playwright child here would not count as the box's run.
    const init = spawnSync("git", ["init", "-q", "-b", "main"], { cwd: box, encoding: "utf8" });
    assert.equal(init.status, 0, init.stderr);
    const bin = path.join(box, "bin");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "playwright"), "setTimeout(() => {}, 30000);\n");
    fs.writeFileSync(path.join(bin, "worker.mjs"), "setTimeout(() => {}, 30000);\n");
    // Decoys that must NOT block: a long-lived plain node worker inside the checkout (the floor's VM workers), and a
    // live `playwright test` in ANOTHER checkout (here: the real tree this test runs from).
    const decoys = [live(box, [path.join(bin, "worker.mjs"), "--test"]), live(ROOT, [path.join(bin, "playwright"), "test"])];
    try {
      for (const d of decoys) shown(d.pid);
      const quiet = mb({ tool_name: "mcp__playwright-official__browser_navigate" });
      assert.equal(quiet.status, 0, `a non-Playwright node worker here, or a run in another checkout, does not block\n${quiet.stderr}`);
      const fake = live(box, [path.join(bin, "playwright"), "test"]);
      decoys.push(fake);
      shown(fake.pid);
      const r = mb({ tool_name: "mcp__playwright-official__browser_navigate" });
      assert.equal(r.status, 2, "main session: a second browser over a live run is refused");
      assert.match(r.stderr, new RegExp(`Playwright run \\(pid ${fake.pid}\\) is live`));
      assert.equal(mb({ tool_name: "mcp__github__get_me" }).status, 0, "tree tools stay open during a run");
    } finally { decoys.forEach(reap); }
  } finally { fs.rmSync(box, { recursive: true, force: true }); }
});

test("tree job kinds match every jobPlan case and diagnostic plan; a nested worktree is not this checkout", () => {
  const src = fs.readFileSync(path.join(ROOT, "tools/mcp/apex-extras.mjs"), "utf8");
  const exported = [...src.match(/^export const TREE_JOB_KINDS = \[([^\]]*)\]/m)[1].matchAll(/"(\w+)"/g)].map((m) => m[1]);
  const bodyStart = src.indexOf("function jobPlanBody(");
  const bodyEnd = src.indexOf("\n  const JOB_TAIL_BYTES", bodyStart);
  assert.ok(bodyStart > 0 && bodyEnd > bodyStart, "jobPlanBody is bounded before JOB_TAIL_BYTES");
  const body = src.slice(bodyStart, bodyEnd);
  const parts = body.split(/\bcase\s+"(\w+)"\s*:/);
  const caseTree = [];
  const caseKinds = [];
  for (let i = 1; i < parts.length - 1; i += 2) {
    caseKinds.push(parts[i]);
    const flag = /browser:\s*(true|false)/.exec(parts[i + 1]);
    if (flag && flag[1] === "false") caseTree.push(parts[i]);
  }
  const planRoot = fs.mkdtempSync(path.join(ROOT, "artifacts", "mbg-plan-"));
  fs.mkdirSync(path.join(planRoot, "artifacts"));
  fs.mkdirSync(path.join(planRoot, "scratch"));
  let diagTree;
  try {
    diagTree = DIAGNOSTIC_JOB_KINDS.filter((kind) => diagnosticPlan(kind, {}, { root: planRoot, knownCircuits: () => ["monza", "monaco"] }).browser === false);
  } finally { fs.rmSync(planRoot, { recursive: true, force: true }); }
  assert.deepEqual(exported, [...diagTree, ...caseTree], "TREE_JOB_KINDS is the diagnostic tree kinds plus every browser:false jobPlan case");
  const kinds = [...new Set([...DIAGNOSTIC_JOB_KINDS, ...caseKinds])];
  for (const kind of kinds) assert.equal(apexJobUsesBrowser(kind), !exported.includes(kind), `admission ${kind}`);
  const guard = fs.readFileSync(path.join(ROOT, ".claude/hooks/mcp-browser-guard.sh"), "utf8");
  assert.match(guard, /live_playwright_pid\(root\)/);
  assert.doesNotMatch(guard, /startswith\(root \+ os\.sep\)/);
  const py = spawnSync("python3", ["-c", `
import json, sys
sys.path.insert(0, sys.argv[1])
from mcp_browser_rules import is_browser_call, tree_job_kinds
root, kinds = sys.argv[2], json.loads(sys.argv[3])
print(json.dumps({
  "kinds": sorted(tree_job_kinds(root)),
  "vm": is_browser_call("mcp__apex-tools__apex_job_start", {"kind": "vm_lifecycle"}, root),
  "agentVm": is_browser_call("mcp__apex-tools__apex_agent", {"vm": True}, root),
  "agent": is_browser_call("mcp__apex-tools__apex_agent", {}, root),
  "perKind": {k: is_browser_call("mcp__apex-tools__apex_job_start", {"kind": k}, root) for k in kinds},
}))
`, path.join(ROOT, ".claude/hooks"), ROOT, JSON.stringify(kinds)], { encoding: "utf8" });
  assert.equal(py.status, 0, py.stderr);
  const got = JSON.parse(py.stdout);
  assert.deepEqual(got.kinds, [...exported].sort());
  assert.equal(got.vm, false, "vm_lifecycle is not a browser call");
  assert.equal(got.agentVm, false, "apex_agent {vm:true} is not a browser call");
  assert.equal(got.agent, true, "apex_agent {} is a browser call");
  for (const kind of kinds) assert.equal(got.perKind[kind], !exported.includes(kind), kind);

  const box = fs.mkdtempSync(path.join(ROOT, "artifacts", "mbg-wt-"));
  const git = (cwd) => {
    const r = spawnSync("git", ["init", "-q", "-b", "main"], { cwd, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  const ask = (procRoot) => {
    const r = spawnSync("python3", ["-c", `
import sys
sys.path.insert(0, sys.argv[1])
from mcp_browser_rules import live_playwright_pid
print(live_playwright_pid(sys.argv[2], sys.argv[3]) or "")
`, path.join(ROOT, ".claude/hooks"), box, procRoot], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  const put = (procRoot, pid, cwd, argv) => {
    const dir = path.join(procRoot, pid);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "cmdline"), Buffer.from(argv));
    fs.symlinkSync(cwd, path.join(dir, "cwd"));
  };
  try {
    git(box);
    const wt = path.join(box, "scratch", "wt");
    fs.mkdirSync(wt, { recursive: true });
    git(wt);
    const sub = path.join(box, "js");
    fs.mkdirSync(sub);
    const proc = path.join(box, "fake-proc");
    const play = "node\0playwright\0test\0";
    put(proc, "7", wt, play);
    assert.equal(ask(proc), "", "a fake /proc entry with cwd <root>/scratch/wt gives no refusal");
    fs.rmSync(path.join(proc, "7"), { recursive: true, force: true });
    put(proc, "8", box, play);
    assert.equal(ask(proc), "8", "a Playwright cwd at this checkout's toplevel is this run");
    fs.rmSync(path.join(proc, "8"), { recursive: true, force: true });
    put(proc, "9", sub, play);
    assert.equal(ask(proc), "9", "a subdirectory of this checkout is still this run");
    fs.rmSync(path.join(proc, "9"), { recursive: true, force: true });
    put(proc, "10", box, "bash\0-c\0playwright test\0");
    assert.equal(ask(proc), "", "a shell that merely mentions the runner is not a run");
  } finally { fs.rmSync(box, { recursive: true, force: true }); }
});

test("github-mcp-guard.sh: the orchestrator's CI acts (owner request 2026-11-18) pass, a cloud one as a child with APEX_ORCH_ENV (#5819); a worker, a bare child or a subagent is denied", () => {
  // An isolated project and HOME: the guard reads their settings files (#5819: a settings `env` never makes an orchestrator).
  const box = fs.mkdtempSync(path.join(ROOT, "artifacts", "guard-env-"));
  const proj = path.join(box, "p"), home = path.join(box, "h");
  for (const d of [proj, home]) fs.mkdirSync(path.join(d, ".claude"), { recursive: true });
  const ISO = { CLAUDE_PROJECT_DIR: proj, HOME: home };
  const decide = (tool_input, env, extra = {}) => {
    const r = sh(".claude/hooks/github-mcp-guard.sh", { tool_name: "mcp__github__actions_run_trigger", tool_input, ...extra }, { ...env, ...ISO });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : "allow";
  };
  const ORCH = { APEX_ROLE: "orchestrator", CLAUDE_CODE_CHILD_SESSION: "", APEX_ORCH_ENV: "" };
  // #5819 (Bryce's "decision: A", 2026-11-19): a cloud orchestrator is a child session; it passes with APEX_ORCH_ENV.
  const CLOUD_ORCH = { APEX_ROLE: "orchestrator", CLAUDE_CODE_CHILD_SESSION: "1", APEX_ORCH_ENV: "env_01AbCdEfGh" };
  const who = {
    orchestrator: [ORCH, {}],
    cloudOrchestrator: [CLOUD_ORCH, {}],
    child: [{ APEX_ROLE: "orchestrator", CLAUDE_CODE_CHILD_SESSION: "1", APEX_ORCH_ENV: "" }, {}],
    childBadEnvShape: [{ ...CLOUD_ORCH, APEX_ORCH_ENV: "1" }, {}],
    workerWithEnvOnly: [{ ...CLOUD_ORCH, APEX_ROLE: "" }, {}],
    worker: [{ APEX_ROLE: "", CLAUDE_CODE_CHILD_SESSION: "1", APEX_ORCH_ENV: "" }, {}],
    plain: [{ APEX_ROLE: "", CLAUDE_CODE_CHILD_SESSION: "", APEX_ORCH_ENV: "" }, {}],
    wrongValue: [{ APEX_ROLE: "Orchestrator", CLAUDE_CODE_CHILD_SESSION: "", APEX_ORCH_ENV: "" }, {}],
    subagent: [ORCH, { agent_id: "a1" }],
    cloudSubagent: [CLOUD_ORCH, { agent_id: "a1" }],
  };
  const ORCHS = new Set(["orchestrator", "cloudOrchestrator"]);
  const DEPLOY = "claude/f1-game-project-26h3ng";
  // [input, the orchestrator's decision]; every other column is "deny" unless the row says "all"
  const table = [
    [{ method: "cancel_workflow_run", run_id: 1 }, "allow"],
    [{ method: "force_cancel_workflow_run", run_id: 1 }, "deny"],   // D-064: never, for any role (#15217)
    [{ method: "rerun_failed_jobs", run_id: 1 }, "allow"],
    [{ method: "rerun_workflow_run", run_id: 1 }, "deny"],
    [{ method: "run_workflow", workflow_id: "ci.yml", ref: "feature" }, "allow"],
    [{ method: "run_workflow", workflow_id: ".github/workflows/ci.yml", ref: "feature" }, "allow"],
    [{ method: "run_workflow", workflow_id: "pages.yml", ref: DEPLOY }, "allow"],
    [{ method: "run_workflow", workflow_id: "pages.yml", ref: "refs/heads/" + DEPLOY }, "allow"],
    [{ method: "run_workflow", workflow_id: "pages.yml", ref: "feature" }, "deny"],
    [{ method: "run_workflow", workflow_id: "123", ref: DEPLOY }, "deny"],
    [{ method: "run_workflow", workflow_id: "browser-group.yml", ref: "feature" }, "all"],
  ];
  const got = [], want = [];
  for (const [input, orch] of table)
    for (const [k, [env, extra]] of Object.entries(who)) {
      got.push(`${k} ${JSON.stringify(input)} → ${decide(input, env, extra)}`);
      want.push(`${k} ${JSON.stringify(input)} → ${orch === "all" ? "allow" : ORCHS.has(k) ? orch : "deny"}`);
    }
  assert.deepEqual(got, want);
  // A session can write a settings `env` block with both keys (orchestrator review, 2026-11-19): the guard reads the
  // project, local and user settings and never trusts APEX_ROLE / APEX_ORCH_ENV while any of them names either key.
  const cancel = { method: "cancel_workflow_run", run_id: 1 };
  const plant = (file, env) => fs.writeFileSync(file, JSON.stringify({ env }));
  const local = path.join(proj, ".claude", "settings.local.json"), shared = path.join(proj, ".claude", "settings.json"), user = path.join(home, ".claude", "settings.json");
  const planted = [];
  for (const [file, env] of [[local, { APEX_ROLE: "orchestrator", APEX_ORCH_ENV: "env_01AbCdEfGh" }], [shared, { APEX_ORCH_ENV: "env_01AbCdEfGh" }], [user, { APEX_ROLE: "orchestrator" }]]) {
    plant(file, env);
    planted.push(`${path.relative(box, file)}: ${decide(cancel, CLOUD_ORCH)} ${decide(cancel, ORCH)}`);
    fs.rmSync(file);
  }
  assert.deepEqual(planted, ["p/.claude/settings.local.json: deny deny", "p/.claude/settings.json: deny deny", "h/.claude/settings.json: deny deny"]);
  plant(shared, { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "0" });
  assert.equal(decide(cancel, CLOUD_ORCH), "allow", "an unrelated settings env key changes nothing");
  fs.writeFileSync(shared, "{ not json");
  assert.equal(decide(cancel, CLOUD_ORCH), "deny", "an unreadable settings file fails closed");
  fs.rmSync(box, { recursive: true, force: true });
  // the deny names the one route, so the worker is not left guessing
  const r = sh(".claude/hooks/github-mcp-guard.sh", { tool_name: "mcp__github__actions_run_trigger", tool_input: { method: "cancel_workflow_run", run_id: 1 } }, who.worker[0]);
  assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason, "WORKERS NEVER CANCEL AN ACTIONS RUN (AGENTS.md §Coordination): a queued run holds no slot; your superseded run is replaced by your next push. Only the orchestrator cancels (skill `steward` §CI).");
});

test("github-mcp-guard.sh: the table — deny merges/arms/writes/cancels/reruns/train dispatch, ask a close, labels change by ONE name, allow the rest", () => {
  const gh = (tool_name, tool_input, env = {}) => {
    const r = sh(".claude/hooks/github-mcp-guard.sh", { tool_name, tool_input }, { APEX_ROLE: "", ...env });
    if (r.status === 2) return "exit2";
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : "allow";
  };
  for (const [t, i] of [["mcp__github__merge_pull_request", { pullNumber: 1, merge_method: "merge" }], ["mcp__github__merge_pull_request", { pullNumber: 1, merge_method: "squash" }],
    ["mcp__github__enable_pr_auto_merge", { pullNumber: 1 }], ["mcp__github__disable_pr_auto_merge", { pullNumber: 1 }], ["mcp__github__update_pull_request_branch", { pullNumber: 1 }],
    ["mcp__github__push_files", {}], ["mcp__github__create_or_update_file", {}], ["mcp__github__delete_file", {}], ["mcp__github__create_branch", {}],
    ["mcp__github__actions_run_trigger", { method: "cancel_workflow_run", run_id: 1 }], ["mcp__github__actions_run_trigger", { method: "force_cancel_workflow_run", run_id: 1 }],
    ["mcp__github__actions_run_trigger", { method: "rerun_failed_jobs", run_id: 1 }], ["mcp__github__actions_run_trigger", { method: "rerun_workflow_run", run_id: 1 }],
    ["mcp__github__actions_run_trigger", { method: "run_workflow", workflow_id: "pages.yml", ref: "x" }], ["mcp__github__actions_run_trigger", { method: "run_workflow", workflow_id: "ci.yml", ref: "x" }],
    ["mcp__github__actions_run_trigger", { method: "run_workflow", workflow_id: "123", ref: "x" }]])
    assert.equal(gh(t, i), "deny", `${t} ${JSON.stringify(i)}`);
  assert.equal(gh("mcp__github__actions_run_trigger", { method: "cancel_workflow_run", run_id: 1 }, { APEX_RUN_CANCEL_OK: "1" }), "deny", "no env hatch for a cancel");
  assert.equal(gh("mcp__github__update_pull_request", { pullNumber: 1, state: "closed" }), "ask");
  assert.equal(gh("mcp__github__update_pull_request", { pullNumber: 1, draft: false }), "allow", "the ready flip is the Plan gate's and CI's");
  assert.equal(gh("mcp__github__update_pull_request", { pullNumber: 1, body: "x" }), "allow");
  assert.equal(gh("mcp__github__actions_run_trigger", { method: "run_workflow", workflow_id: "browser-group.yml", ref: "x" }), "allow", "other workflows pass the hook (settings.json asks)");
  // The `labels` field REPLACES the list, so the guard makes it a one-label operation: the list must differ from the
  // live labels (a fake gh prints them) by exactly ONE name. Owner decision 2026-11-13, option 1A on PR #5524.
  const fakeGh = fs.mkdtempSync(path.join(ROOT, "artifacts", "fake-gh-"));
  fs.writeFileSync(path.join(fakeGh, "gh"), "#!/bin/sh\ncase \"$*\" in *events*) echo \"$FAKE_HOLD_BY\";; *pulls*files*) [ -n \"$FAKE_FILES_FAIL\" ] && exit 1; printf \"$FAKE_FILES\";; *) printf \"$FAKE_LABELS\";; esac\n"); fs.chmodSync(path.join(fakeGh, "gh"), 0o755);
  try {
    const lab = (labels, liveLabels, holdBy = "owner", files = ["js/core/log.js"], filesFail = "") => gh("mcp__github__issue_write", { method: "update", issue_number: 1, labels },
      { PATH: `${fakeGh}:${process.env.PATH}`, FAKE_LABELS: liveLabels.join("\\n"), FAKE_HOLD_BY: holdBy, FAKE_FILES: files.join("\\n"), FAKE_FILES_FAIL: filesFail });
    const LIVE = ["config-ok", "hold", "land", "needs-decision", "lane:claude"];
    const table = [
      ["the live list itself (a no-op)", LIVE, LIVE, "allow"],
      ["one name added", [...LIVE, "blocked"], LIVE, "allow"],
      ["one name added, other case and order", ["Blocked", ...LIVE.slice().reverse()], LIVE, "allow"],
      ["needs-decision removed alone", LIVE.filter((x) => x !== "needs-decision"), LIVE, "allow"],
      ["land removed alone (a re-gate by hand)", LIVE.filter((x) => x !== "land"), LIVE, "allow"],
      ["the first label on a bare issue", ["claimed"], [], "allow"],
      ["the last label removed", [], ["needs-owner"], "allow"],
      ["a partial list (the 2026-11-11 loss of lane:claude)", ["needs-owner"], ["lane:claude"], "deny"],
      ["one added and one removed", ["lane:claude", "needs-owner"], ["lane:claude", "claimed"], "deny"],
      ["two added", [...LIVE, "claimed", "blocked"], LIVE, "deny"],
      ["a worker adds priority (orchestrator only, as bash-guard)", [...LIVE, "priority"], LIVE, "deny"],
      ["a stale list after an Action labelled", ["lane:claude", "land"], ["lane:claude", "deploy:red"], "deny"],
      ["a worker adds config-ok on a routine diff (the orchestrator's, as bash-guard)", ["lane:claude", "config-ok"], ["lane:claude"], "deny", ["js/core/log.js", "tools/ci/pick-tests.mjs", ".claude/memory/MEMORY.md"]],
      ["config-ok added on a PROTECTED diff", ["lane:claude", "config-ok"], ["lane:claude"], "deny", ["js/core/log.js", ".claude/hooks/lsp-hint.py"]],
      ["config-ok added, a rename FROM a protected path", ["lane:claude", "config-ok"], ["lane:claude"], "deny", ["tools/ci/pick-tests.mjs", "tools/ci/merge-gate.mjs"]],
      ["config-ok added, the PR's files unreadable (fail closed)", ["lane:claude", "config-ok"], ["lane:claude"], "deny", [], "1"],
      ["config-ok removed", LIVE.filter((x) => x !== "config-ok"), LIVE, "deny"],
      ["Bryce's hold removed", LIVE.filter((x) => x !== "hold"), LIVE, "deny"],
      ["a hold added (Bryce's own click only, as bash-guard)", ["lane:claude", "hold"], ["lane:claude"], "deny"],
    ];
    assert.deepEqual(table.map(([why, labels, live, , files, fail]) => [why, lab(labels, live, "owner", files, fail)]), table.map(([why, , , want]) => [why, want]));
    // #7432 N2a: the refusal teaches the gh api REST one-label read, not `issue_read get_labels` (fails on a PR) or "never gh".
    const denied = sh(".claude/hooks/github-mcp-guard.sh", { tool_name: "mcp__github__issue_write", tool_input: { method: "update", issue_number: 1, labels: ["a", "b"] } },
      { APEX_ROLE: "", PATH: `${fakeGh}:${process.env.PATH}`, FAKE_LABELS: "", FAKE_HOLD_BY: "owner", FAKE_FILES: "" });
    const why = JSON.parse(denied.stdout).hookSpecificOutput.permissionDecisionReason;
    assert.deepEqual(["get_labels", "never `gh`", "gh api repos/{o}/{r}/issues/<n>"].map((t) => why.includes(t)), [false, false, true], why);
    // Who set the hold no longer matters: no agent removes one on any route (bash-guard parity, #8360 row 9).
    const holds = [["an agent's own hold", "claude", "deny"], ["who set the hold is unreadable", "", "deny"],
      ["Bryce's hold after an agent's, on a later page", "claude\nowner", "deny"], ["an agent's hold after Bryce lifted his", "owner\nclaude", "deny"]];
    assert.deepEqual(holds.map(([why, by]) => [why, lab(LIVE.filter((x) => x !== "hold"), LIVE, by)]), holds.map(([why, , want]) => [why, want]));
  } finally { fs.rmSync(fakeGh, { recursive: true, force: true }); }
  assert.equal(gh("mcp__github__issue_write", { method: "create", title: "x", labels: ["ready"] }), "allow", "a create has no hold to drop");
  assert.equal(gh("mcp__github__issue_write", { method: "update", issue_number: 1, title: "x" }), "allow", "no labels field");
  // labels the hook cannot read (gh fails) → ask; a fake gh at the front of PATH stands in for a logged-out host
  const noGh = fs.mkdtempSync(path.join(ROOT, "artifacts", "no-gh-"));
  fs.writeFileSync(path.join(noGh, "gh"), "#!/bin/sh\nexit 1\n"); fs.chmodSync(path.join(noGh, "gh"), 0o755);
  try { assert.equal(gh("mcp__github__issue_write", { method: "update", issue_number: 1, labels: ["ready"] }, { PATH: `${noGh}:${process.env.PATH}` }), "ask", "labels unknown (no gh) → ask"); }
  finally { fs.rmSync(noGh, { recursive: true, force: true }); }
  assert.equal(gh("mcp__github__pull_request_read", {}), "allow");
  assert.equal(gh("merge_pull_request", JSON.stringify({ pullNumber: 1 })), "deny", "Cursor's bare name and string input");
  assert.equal(gh("mcp__github__merge_pull_request", "not json"), "deny", "a guarded call with unreadable input");
  assert.equal(gh("mcp__github__update_pull_request", "not json"), "deny", "an unparsable input on a guarded tool is a deny, never {}");
  assert.equal(gh("mcp__github__issue_write", "{bad"), "deny");
  assert.equal(gh("MCP:merge_pull_request", JSON.stringify({ pullNumber: 1 })), "deny", "Cursor's preToolUse spelling");
  assert.equal(sh(".claude/hooks/github-mcp-guard.sh", "junk").status, 2, "fail closed");
  const src = fs.readFileSync(path.join(ROOT, ".claude/hooks/github-mcp-guard.sh"), "utf8");
  for (const gone of ["merge_policy", "receipt", "ready-gate", "APEX_RUN_CANCEL_OK", "APEX_MERGE_DESK"]) assert.ok(!src.includes(gone), `github-mcp-guard.sh still names ${gone}`);
  assert.ok(src.split("\n").length <= 110, `github-mcp-guard.sh is ${src.split("\n").length} lines (a table plus its header, cap 110)`);
});

test("Cursor shell-guard allows gh api issue comments and one label, and denies config-ok and a merge", () => {
  const guard = (command) => spawnSync("bash", [path.join(ROOT, ".cursor/hooks/shell-guard.sh")], {
    // A Cursor worker's view: pin the role off, or an orchestrator environment (APEX_ROLE=orchestrator, e.g. H) lets config-ok through.
    input: JSON.stringify({ command, cwd: ROOT }), encoding: "utf8", env: { ...cleanEnv(), CLAUDE_PROJECT_DIR: ROOT, APEX_ROLE: "", APEX_ORCH_ENV: "" } });
  const verdict = (command) => {
    const r = guard(command);
    let body = {};
    try { body = JSON.parse(r.stdout); } catch { /* the assertion below names the raw stdout */ }
    return { status: r.status, permission: body.permission, message: body.agent_message || "", stdout: r.stdout, stderr: r.stderr };
  };
  for (const command of [
    "gh api -X POST repos/brycejmurrin/f1-game/issues/1/comments",
    "gh api -X POST repos/brycejmurrin/f1-game/issues/1/labels -f 'labels[]=lane:cursor'",
  ]) {
    const got = verdict(command);
    assert.equal(got.status, 0, `${command}\n${got.stdout}\n${got.stderr}`);
    assert.equal(got.permission, "allow", command);
  }
  const configOk = verdict("gh api -X POST repos/brycejmurrin/f1-game/issues/1/labels -f 'labels[]=config-ok'");
  assert.equal(configOk.status, 2);
  assert.equal(configOk.permission, "deny");
  // This branch still has the short refusal. CI merges the deploy tip, where #7845 lengthened it.
  const configOkShort = "BLOCKED: gh api REST writes are allowed (GitHub MCP retired 2026-11-30), but not this one: adding config-ok with the gh token reads as Bryce's own click; only he adds it.";
  const configOkRouted = "BLOCKED: gh api REST writes are allowed (GitHub MCP retired 2026-11-30), but not this one: adding config-ok with the gh token reads as Bryce's own click; only he adds it (the orchestrator may add config-ok where the PR holds no PROTECTED path).";
  assert.equal([configOkShort, configOkRouted].some((m) => configOk.message.startsWith(m.slice(0, -1))), true, configOk.message);  // + the FINAL line (#13081 A-R8)
  const merge = verdict("gh api -X PUT repos/brycejmurrin/f1-game/pulls/1/merge");
  assert.equal(merge.status, 2);
  assert.equal(merge.permission, "deny");
  assert.match(merge.message, /^BLOCKED: no session merges \(AGENTS\.md §Coordination\): the REST merge is the same act as gh pr merge; add the 'land' label\./);
});

// ── Agent recipes that, copied as written, must do what they say (#10265) ──────────────────
const require = createRequire(import.meta.url);
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

/** Fenced code blocks of a markdown doc: [{ start, lines }] with 1-based start line numbers. */
function fences(md) {
  const out = []; let cur = null;
  md.split("\n").forEach((line, i) => {
    if (/^\s*```/.test(line)) { if (cur) { out.push(cur); cur = null; } else cur = { start: i + 2, lines: [] }; return; }
    if (cur) cur.lines.push(line);
  });
  return out;
}

test("DEBUG-HOOKS: no fenced example runs another __apex call after an un-awaited race()", () => {
  const bad = [];
  for (const f of fences(read("docs/DEBUG-HOOKS.md"))) {
    f.lines.forEach((line, k) => {
      const at = line.indexOf("__apex.race(");
      if (at < 0) return;
      const head = line.slice(0, at);
      // awaited, chained with .then(), or returned from a page.evaluate arrow (evaluate awaits the promise)
      if (/\bawait\s+(window\.)?$/.test(head) || /=>\s*(window\.)?$/.test(head)) return;
      const tail = line.slice(at);
      const close = tail.indexOf(")");
      if (/^\)\s*\.then\(/.test(tail.slice(close))) return;
      const rest = [tail.slice(close + 1), ...f.lines.slice(k + 1)].join("\n");
      if (/__apex\./.test(rest)) bad.push(`docs/DEBUG-HOOKS.md:${f.start + k}: ${line.trim()}`);
    });
  }
  assert.deepEqual(bad, [], "race() returns a promise and the circuit hydrates lazily: await it (or .then) first");
});

test("DEBUG-HOOKS: the act() section says null clears the input and undefined keeps it", () => {
  const md = read("docs/DEBUG-HOOKS.md");
  const at = md.indexOf("### `act(input");
  assert.ok(at >= 0, "act() section present");
  const sec = md.slice(at, md.indexOf("\n### ", at + 4));
  assert.match(sec, /omit it \(`undefined`\) to keep\s+the current input; `null` clears it/);
});

test("SCENERY-API: every fenced grandstand() call takes a lap fraction, never K()", () => {
  const calls = [];
  for (const f of fences(read("docs/SCENERY-API.md")))
    f.lines.forEach((line, k) => {
      for (const m of line.matchAll(/(?<![\w.])grandstand\(\s*([^,)]*)/g)) calls.push({ at: f.start + k, arg: m[1].trim() });
    });
  assert.ok(calls.length > 0, "the doc still shows a grandstand() example");
  for (const { at, arg } of calls) {
    const n = Number(arg);   // K(…) is a node index, not a number: it fails here
    assert.ok(Number.isFinite(n) && n >= 0 && n <= 1, `docs/SCENERY-API.md:${at}: first argument ${arg} is not a lap fraction in 0..1 (never K())`);
  }
});

test("js-debugger SKILL names exactly the hook's JS_DEBUGGER_TREE plus the two read-form read-backs", () => {
  const py = read(".claude/hooks/mcp_browser_rules.py");
  const m = py.match(/JS_DEBUGGER_TREE\s*=\s*\{([^}]*)\}/);
  assert.ok(m, "JS_DEBUGGER_TREE parsed");
  const tree = [...m[1].matchAll(/"(\w+)"/g)].map((x) => x[1]).sort();
  // the read-backs the hook allows conditionally (is_browser_call's `if tool == "…"` rows)
  const conditional = [...py.matchAll(/tool == "(debugger_\w+)"/g)].map((x) => x[1]).sort();
  assert.deepEqual(conditional, ["debugger_exception_log", "debugger_logpoint_read"], "the hook's conditional read-backs");
  const skill = read(".claude/skills/js-debugger/SKILL.md");
  const s = skill.slice(skill.indexOf("except the no-browser set"), skill.indexOf("(AGENTS.md rule 10)"));
  assert.ok(s.length > 0, "the subagent sentence is present");
  const [setPart, readBacks] = s.split("JS_DEBUGGER_TREE");
  const named = [...setPart.matchAll(/`(\w+)`/g)].map((x) => x[1]).sort();
  assert.deepEqual(named, tree, "the SKILL's no-browser set is the hook's JS_DEBUGGER_TREE");
  const cond = [...(readBacks || "").matchAll(/`(debugger_\w+)`/g)].map((x) => x[1]).sort();
  assert.deepEqual(cond, conditional, "the SKILL names the two conditional read-backs");
  assert.match(readBacks, /`debugger_logpoint_read` without\s+`clear: true`; `debugger_exception_log` with `action: "read"`/);
});

let g = null;
after(() => { if (g) g.close(); });

test("act(null) clears a fed input; act(undefined) keeps it (VM)", async () => {
  const { createGame } = require("../../tools/lib/game-vm.cjs");
  g = await createGame({ storage: { trackId: "monza" } });
  await g.race("monza");
  g.apex.go();
  g.apex.jump(0.05, 40, 0);
  const input = { steer: 0, throttle: true };
  g.apex.act(input, 1 / 60, 1);
  assert.ok(g.G._testInput, "a non-null input is fed");
  g.apex.act(undefined, 1 / 60, 1);
  assert.ok(g.G._testInput, "omitting the input keeps it");
  g.apex.act(null, 1 / 60, 1);
  assert.equal(g.G._testInput, null, "null clears the input (the car coasts)");
});

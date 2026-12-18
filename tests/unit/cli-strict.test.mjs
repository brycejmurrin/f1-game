/* cli-strict.test.mjs — one PR-argument contract for the tools/ci CLIs, and a ratchet on the ones that are not strict
 * (#13315, plan #13309 B4).
 *
 * On 2026-12-17 `node tools/ci/ready-gate.mjs 13289` read nothing from the bare 13289: its hand-rolled opt() skipped
 * positionals, so it judged the local HEAD and refused, and the caller took that for #13289's verdict. Three halves:
 *  1. prArg (tools/lib/cli-args.mjs): a bare integer is `--pr <n>`, `--k=v` reads as `--k v`, and an unknown flag,
 *     a stray positional or two disagreeing PR numbers are refused, never dropped.
 *  2. The PR CLIs on it: `ready-gate.mjs 13289` judges PR #13289 (stubbed API), merge-gate reads a bare number too,
 *     and each refuses an unknown flag and a stray positional before any GitHub read.
 *  3. STATIC RATCHET over the tools/ci roster (every git-tracked tools/ci/*.mjs|cjs|js that reads process.argv or has
 *     a shebang): it parses argv through a strict reader, or it is named in tests/data/strict-args-offenders.json.
 *     A listed CLI that became strict FAILS until its line is deleted, and the list may never grow past its baseline,
 *     so the offender count only falls.
 *
 * Run: node --test tests/unit/cli-strict.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { prArg } from "../../tools/lib/cli-args.mjs";
import { main as readyGate } from "../../tools/ci/ready-gate.mjs";
import { main as mergeGate } from "../../tools/ci/merge-gate.mjs";
import { main as shipPr } from "../../tools/ci/ship-pr.mjs";
import { main as closingRefs } from "../../tools/ci/closing-refs.mjs";
import { main as syncStep } from "../../tools/ci/sync-step.mjs";
import { main as handoffCheck } from "../../tools/ci/handoff-check.mjs";
import { main as checkStatus } from "../../tools/ci/check-status.mjs";
import { main as trainStatus } from "../../tools/ci/train-status.mjs";

const OFFENDERS_FILE = "tests/data/strict-args-offenders.json";
/** The offender count when the ratchet started (2026-12-18). It only falls: lower it when you delete lines. */
const BASELINE = 73;

const STRAY = (a) => `unexpected argument "${a}": the only bare argument is a PR number (13289 or #13289)`;
/** The first line of a refusal, with a tool prefix and the near-miss tail dropped. */
const refusal = (line) => String(line).split("\n")[0].replace(/^(ship refused:|sync-step:|\[ready-gate\]|= merge-gate error —) /, "").split(" — ")[0].split("; accepts")[0];
const noApi = () => { throw new Error("a refused argv must not reach GitHub"); };

// ---- half 1: prArg ----

test("prArg: a bare integer (or #n) is --pr <n>; --k=v and --k v read alike; the normalised argv keeps flag order", () => {
  const opts = { values: ["--sha", "--timeout"], bools: ["--json", "--wait"] };
  assert.deepEqual(prArg(["13289"], opts), { pr: "13289", argv: ["--pr", "13289"], error: null });
  assert.deepEqual(prArg(["#13289", "--json"], opts), { pr: "13289", argv: ["--json", "--pr", "13289"], error: null });
  assert.deepEqual(prArg(["--pr=13289"], opts).argv, ["--pr", "13289"]);
  assert.deepEqual(prArg(["--pr", "#7", "--wait", "--timeout=5"], opts).argv, ["--pr", "7", "--wait", "--timeout", "5"]);
  assert.deepEqual(prArg(["--timeout", "-5"], opts).argv, ["--timeout", "-5"], "a value flag takes a dash value; the tool's own range check refuses it");
  assert.deepEqual(prArg(["--sha", ""], opts).argv, ["--sha", ""], "an empty value stays the flag's value (land.yml passes --sha \"$h\")");
  assert.deepEqual(prArg(["7", "--pr", "7"], opts), { pr: "7", argv: ["--pr", "7"], error: null }, "the same number twice agrees");
  assert.deepEqual(prArg([], opts), { pr: null, argv: [], error: null });
  assert.deepEqual(prArg(["--wait", "13289"], opts).pr, "13289", "a bool never swallows the number after it");
});

test("prArg refuses, never drops: an unknown flag (near misses named), a stray positional, two PR numbers, a bad --pr value, a value on a bool", () => {
  const opts = { values: ["--sha"], bools: ["--json", "--wait"] };
  const err = (argv) => prArg(argv, opts).error || "";
  const ACCEPTS = "\n  accepts: --pr --sha --json --wait --help -h";
  assert.equal(err(["--jsno"]), `unknown flag --jsno — did you mean --json?${ACCEPTS}`);
  assert.equal(err(["--bogus", "7"]), `unknown flag --bogus${ACCEPTS}`);
  assert.equal(err(["-x"]), `unknown flag -x${ACCEPTS}`);
  assert.equal(err(["abc123"]), STRAY("abc123"), "a bare SHA is not read as a PR (nor ignored)");
  assert.equal(err(["7", "8"]), "one PR number only: got 7 and 8");
  assert.equal(err(["--pr", "7", "8"]), "one PR number only: got 7 and 8", "--pr and the bare number disagree");
  assert.equal(err(["--pr", "x"]), "--pr needs a PR number, got \"x\"");
  assert.equal(err(["--pr"]), "--pr needs a PR number");
  assert.equal(err(["--pr", "--json"]), "--pr needs a PR number");
  assert.equal(err(["--json=1"]), "--json takes no value (got \"--json=1\")");
  assert.equal(err(["7", "--", "8"]).split(" — ")[0], "unknown flag --");
  assert.deepEqual(prArg(["--bogus"], opts).argv, ["--bogus"], "a refusal hands back the argv untouched");
});

// ---- half 2: the PR CLIs ----

const HEAD = "b".repeat(40);
const PULL = {
  number: 13289, state: "open", draft: true, mergeable_state: "clean", changed_files: 1, title: "t", labels: [],
  head: { sha: HEAD, ref: "claude/x", repo: { id: 1 } }, base: { ref: "claude/f1-game-project-26h3ng", repo: { id: 1 } },
  body: "## Goal\nfix it\n\n## Plan\n- [x] done\n",
};
/** GitHub for PR #13289 only: any other read throws, so a judge of the wrong PR (or of HEAD) cannot pass. */
const github = (reads) => (p) => {
  reads.push(p);
  if (p === "pulls/13289") return { json: PULL };
  if (p.startsWith("pulls/13289/files")) return { json: [{ filename: "tools/ci/ready-gate.mjs" }] };
  throw new Error(`unexpected read ${p}`);
};

test("Done-when (#13315): `ready-gate.mjs 13289` judges PR #13289 (stubbed API), as `--pr 13289` and `--pr=13289` do", () => {
  for (const argv of [["13289"], ["#13289"], ["--pr", "13289"], ["--pr=13289"]]) {
    const reads = [], judged = [], receipts = [], logs = [];
    const code = readyGate(argv, {
      request: github(reads),
      judge: (a) => { judged.push(a.sha); return { state: "passed", evidence: "Structural guards success", code: 0, sha: a.sha, source: "ci" }; },
      receipt: (d) => receipts.push(d), sleep: () => {}, log: (...a) => logs.push(a.join(" ")),
    });
    assert.equal(code, 0, `${argv.join(" ")}: ${logs.join("\n")}`);
    assert.equal(reads[0], "pulls/13289", `${argv.join(" ")} read the PR first`);
    assert.deepEqual(judged, [HEAD], `${argv.join(" ")} judged #13289's head, not the local HEAD`);
    assert.deepEqual([receipts.at(-1).pr, receipts.at(-1).head, receipts.at(-1).ok], [13289, HEAD, true]);
    assert.equal(logs.at(-1).split(" — ")[0], "[ready-gate] = ready-gate passed", logs.at(-1));
  }
});

test("ready-gate refuses an unknown flag, a stray argument and disagreeing numbers before any GitHub read (exit 1)", () => {
  for (const [argv, why] of [[["--bogus"], "unknown flag --bogus"], [["--pr", "13289", "--jsno"], "unknown flag --jsno"], [["abc123"], STRAY("abc123")],
    [["13289", "--pr", "7"], "one PR number only: got 7 and 13289"], [["--local=1"], "--local takes no value (got \"--local=1\")"]]) {
    const logs = [];
    const code = readyGate(argv, { request: noApi, resolve: noApi, judge: noApi, receipt: noApi, log: (...a) => logs.push(a.join(" ")) });
    assert.equal(code, 1, argv.join(" "));
    assert.deepEqual([logs.length, refusal(logs[0]), logs[1].split(" [")[0]], [2, why, "usage: node tools/ci/ready-gate.mjs"], logs.join("\n"));
  }
});

test("merge-gate reads a bare number as --pr and refuses an unknown flag or stray argument (exit 1, no read)", () => {
  const notes = [], logs = [];
  mergeGate(["13289", "--quick"], { request: () => ({ error: "HTTP 404" }), log: (l) => logs.push(l), note: (l) => notes.push(l) });
  assert.equal(notes[0].split("s ").slice(1).join("s "), "PR #13289 --quick: reading GitHub", notes.join("\n"));
  for (const [argv, why] of [[["--pr", "7", "--bogus"], "unknown flag --bogus"], [["--pr", "7", "abc"], STRAY("abc")], [["7", "8"], "one PR number only: got 7 and 8"],
    [["--trusted=1", "--pr", "7"], "--trusted takes no value (got \"--trusted=1\")"]]) {
    const out = [];
    assert.equal(mergeGate(argv, { request: noApi, log: (l) => out.push(l), note: () => {} }), 1, argv.join(" "));
    assert.deepEqual([out.length, out[0].split(" — ")[0], refusal(out[0])], [1, "= merge-gate error", why], out.join("\n"));
  }
  const out = [];
  assert.equal(mergeGate(["--pr=7", "--sha=abc", "--json=x.json", "--max-behind=3"], { request: noApi, log: (l) => out.push(l), note: () => {} }), 1);
  assert.equal(out[0].split(":")[0], "= merge-gate error — --max-behind is gone", "the =-form reaches the tool's own checks");
});

test("the other PR CLIs on prArg refuse an unknown flag and a stray argument before any read", () => {
  const cases = [
    ["ship-pr", (argv, log) => shipPr(argv, { run: noApi, log, getPr: noApi, closing: noApi }), 1],
    ["closing-refs", (argv, log) => closingRefs(argv, { log, getPr: noApi, listOpen: noApi }), 1],
    ["sync-step", (argv, log) => syncStep(argv, { request: noApi, log, env: {} }), 2],
    ["handoff-check", (argv, log) => handoffCheck(argv, { request: noApi, log }), 2],
    ["check-status", (argv, log) => checkStatus(argv, { request: noApi, log }), 2],
    ["train-status", (argv, log) => trainStatus(argv, { request: noApi, log }), 2],
  ];
  for (const [name, run, usage] of cases) {
    for (const [argv, why] of [[["--bogus"], "unknown flag --bogus"], [["13289", "stray"], STRAY("stray")], [["13289", "7"], "one PR number only: got 13289 and 7"]]) {
      const out = [];
      assert.equal(run(argv, (...a) => out.push(a.join(" "))), usage, `${name} ${argv.join(" ")}: ${out.join("\n")}`);
      assert.equal(refusal(out[0]), why, `${name} ${argv.join(" ")}`);
    }
  }
  const probe = spawnSync(process.execPath, ["tools/ci/preflip-probe.mjs", "--bogus"], { cwd: ROOT, encoding: "utf8", timeout: 30_000 });
  assert.equal(probe.status, 2, probe.stderr);
  assert.equal(refusal(probe.stderr), "unknown flag --bogus");
});

test("closing-refs and train-status read a bare number as the PR", () => {
  const out = [];
  const getPr = (n) => ({ json: { number: n, body: "no refs" } });
  closingRefs(["5904"], { log: (l) => out.push(l), getPr, lookup: () => ({ pr: false }) });
  assert.equal(out.at(-1), "= closing-refs clean: #5904", out.join("\n"));
  const seen = [];
  trainStatus(["5"], { log: () => {}, request: (p) => { seen.push(p); return { error: "HTTP 404" }; }, logs: () => ({}) });
  assert.equal(seen[0], "pulls/5", seen.join("\n"));
});

// ---- half 3: the static ratchet ----

const ENTRY = /^#!|process\.argv/m;
const STRICT = /\b(strictFlags|prArg|parseFlags|parseArgs|argGate)\(|\bmakeFlags\(\s*[A-Za-z_.]+\s*,\s*[A-Za-z_[]/;
const roster = execFileSync("git", ["ls-files", "tools/ci"], { cwd: ROOT, encoding: "utf8" }).split("\n")
  .filter((f) => /^tools\/ci\/[^/]+\.(mjs|cjs|js)$/.test(f) && fs.existsSync(path.join(ROOT, f)))
  .filter((f) => ENTRY.test(fs.readFileSync(path.join(ROOT, f), "utf8")));
const rosterSet = new Set(roster);
const strict = (f) => STRICT.test(fs.readFileSync(path.join(ROOT, f), "utf8"));
const { offenders } = JSON.parse(fs.readFileSync(path.join(ROOT, OFFENDERS_FILE), "utf8"));

test("the roster is real: at least 100 tools/ci CLIs, and the PR CLIs on prArg are in it", () => {
  assert.ok(roster.length >= 100, `only ${roster.length} CLIs matched; the ENTRY pattern drifted`);
  for (const f of ["ready-gate", "merge-gate", "ship-pr", "closing-refs", "sync-step", "handoff-check", "check-status", "preflip-probe", "train-status"]) {
    assert.ok(rosterSet.has(`tools/ci/${f}.mjs`) && strict(`tools/ci/${f}.mjs`), `${f} is a strict CLI`);
  }
});

test(`${OFFENDERS_FILE}: sorted, unique, each a tracked tools/ci CLI, and never more than the baseline`, () => {
  assert.deepEqual(offenders, [...new Set(offenders)].sort(), "keep the list sorted and unique");
  for (const f of offenders) assert.ok(rosterSet.has(f), `${f} is not a tracked tools/ci CLI any more; delete the entry`);
  assert.ok(offenders.length <= BASELINE, `${offenders.length} offenders > baseline ${BASELINE}: the count only falls; make the new CLI strict instead`);
});

test("every tools/ci CLI refuses unknown flags (a strict reader) or is a named offender; new CLIs must be strict", () => {
  const listed = new Set(offenders);
  const missing = roster.filter((f) => !listed.has(f) && !strict(f));
  assert.deepEqual(missing, [], "parse argv with prArg (a PR CLI) or strictFlags from tools/lib/cli-args.mjs");
});

test("a fixed offender leaves the list (the ratchet only shrinks)", () => {
  const fixed = offenders.filter(strict);
  assert.deepEqual(fixed, [], `these now parse strictly: delete them from ${OFFENDERS_FILE} and lower BASELINE`);
});

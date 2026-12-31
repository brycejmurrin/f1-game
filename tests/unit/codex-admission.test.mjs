// codex-admission.mjs (#14153): the ledger against a REAL local bare remote, never a mock and never GitHub. Races, kills
// and lost acknowledgements are made by the remote's own hooks, so git's fast-forward check is what is tested.
import "../helpers/git-fixture-env.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { gitIn, initRepo, commitAll } from "../helpers/git-fixture-env.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { ROOT } from "../helpers/root.mjs";
import { main, fold, canMove, parseRequest, ledgerRepo, transact, STATES, LEDGER_BRANCH, LEDGER_FILE } from "../../tools/ci/codex-admission.mjs";
import { REPO } from "../../tools/ci/github-api.mjs";

const U = (c) => `${c.repeat(8)}-${c.repeat(4)}-4${c.repeat(3)}-8${c.repeat(3)}-${c.repeat(12)}`;
const A = U("a"), B = U("b"), C = U("c");
const TA = "task_e_aaa", TB = "task_e_bbb";
const BY = ["--by", "codex:orch-1"];
const ev = (n) => `https://github.com/${REPO}/issues/${n}#issuecomment-42`;
const git = (cwd, ...a) => gitIn(cwd)(...a);

/** A bare remote and a `clone()` that makes a fresh repository knowing only that remote. */
function world({ init = true } = {}) {
  const dir = mkTmpDir("codex-admission-"), bare = path.join(dir, "remote.git");
  git(dir, "init", "-q", "--bare", bare);
  let k = 0;
  const clone = () => {
    const c = path.join(dir, `clone-${k++}`);
    fs.mkdirSync(c);
    initRepo(c)("remote", "add", "origin", bare);
    return c;
  };
  const run = (cwd, ...argv) => {
    const out = [];
    const code = main(argv, { cwd, log: (s) => out.push(String(s)), sleep: () => {} });
    return { code, out: out.join("\n") };
  };
  const w = { dir, bare, clone, run, home: clone() };
  w.do = (...argv) => run(w.home, ...argv);
  w.ok = (...argv) => { const r = w.do(...argv); assert.equal(r.code, 0, r.out); return r; };
  w.reserve = (n, launch, admit = 9) => w.do("reserve", ...BY, "--issue", String(n), "--admit", String(admit), "--launch", launch);
  w.move = (n, launch, to, ...x) => w.do("move", ...BY, "--issue", String(n), "--launch", launch, "--to", to, ...x);
  /** The state a brand-new clone reads: the branch alone. */
  w.read = () => JSON.parse(run(clone(), "status", "--json").out);
  w.at = (launch) => w.read().launches.find((l) => l.launch === launch);
  w.commits = () => Number(git(bare, "rev-list", "--count", LEDGER_BRANCH));
  w.hook = (name, body) => fs.writeFileSync(path.join(bare, "hooks", name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  if (init) w.ok("init", ...BY);
  return w;
}
const stepArgs = (to, n, task) => ["parked", "bound", "delivered"].includes(to) ? ["--task", task] : to === "done" ? ["--pr", "77"]
  : to === "frozen" ? ["--why", "no receipt"] : to === "retired" ? ["--evidence", ev(n)] : [];
const walk = (w, n, launch, task, upTo) => {
  for (const to of ["claimed", "creating", "parked", "bound", "delivered", "done"]) {
    const r = w.move(n, launch, to, ...stepArgs(to, n, task));
    assert.equal(r.code, 0, r.out);
    if (to === upTo) return;
  }
};
/** One command's outcome: its exit code AND the exact line the caller reads. */
const says = (r, code, line, what) => assert.deepEqual([r.code, r.out.trim().split("\n")[0]], [code, line], what);
const refused = (r, why, what) => says(r, 1, `codex-admission refused: ${why}`, what);
const NOBRANCH = "no claude/codex-admission-ledger branch on the remote; a missing ledger is not an empty one";
/** The CLI's main in its own process, on its own clone. */
const child = (cwd, argv) => {
  const src = `import { main } from ${JSON.stringify(pathToFileURL(path.join(ROOT, "tools/ci/codex-admission.mjs")).href)}; process.exitCode = main(${JSON.stringify(argv)}, { cwd: ${JSON.stringify(cwd)} });`;
  const p = spawn(process.execPath, ["--input-type=module", "-e", src], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { out += d; });
  return { p, done: new Promise((res) => p.on("close", (code) => res({ code, out }))) };
};
const until = async (f, what) => {
  for (let i = 0; i < 400; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 25)); }
  assert.fail(`timed out: ${what}`);
};

/** The first two pushes wait for each other inside the remote, before either ref update: both started from one tip.
 *  Up to 60 s: a slow runner can start the second process over 10 s after the first. */
const meet = (w) => w.hook("pre-receive", `cd "${w.dir}"; if mkdir p1 2>/dev/null; then me=p2; elif mkdir p2 2>/dev/null; then me=p1; else exit 0; fi
i=0; while [ ! -d $me ] && [ $i -lt 1200 ]; do sleep 0.05; i=$((i+1)); done; exit 0`);
const met = (w) => assert.ok(fs.existsSync(path.join(w.dir, "p2")), "both pushes met at the remote");

test("two processes reserving the last slot from one tip: exactly one wins", async () => {
  const w = world();
  meet(w);
  const go = (n, launch) => child(w.clone(), ["reserve", ...BY, "--issue", String(n), "--admit", "1", "--launch", launch]).done;
  const rs = await Promise.all([go(1, A), go(2, B)]);
  met(w);
  assert.deepEqual(rs.map((r) => r.code).sort(), [0, 1], JSON.stringify(rs));
  refused(rs.find((r) => r.code === 1), "no slot: 1 open reservation, admit 1");
  assert.equal(w.read().open, 1);
  assert.equal(w.commits(), 2);
});

test("two processes with room for both: the loser reads again and also lands, on a linear history", async () => {
  const w = world();
  meet(w);
  const go = (n, launch) => child(w.clone(), ["reserve", ...BY, "--issue", String(n), "--admit", "2", "--launch", launch]).done;
  const rs = await Promise.all([go(1, A), go(2, B)]);
  met(w);
  assert.deepEqual(rs.map((r) => r.code), [0, 0], JSON.stringify(rs));
  assert.equal(w.read().open, 2);
  assert.equal(git(w.bare, "rev-list", "--merges", LEDGER_BRANCH), "");
});

test("a kill after each transition: a fresh clone recovers the state from the branch alone", async () => {
  const w = world(), landed = path.join(w.dir, "landed"), go = path.join(w.dir, "go");
  // post-receive runs once the ref has moved: the launcher is killed there, before it hears the answer.
  w.hook("post-receive", `touch "${landed}"; i=0; while [ ! -e "${go}" ] && [ $i -lt 200 ]; do sleep 0.05; i=$((i+1)); done`);
  const killed = async (argv) => {
    fs.rmSync(landed, { force: true }); fs.rmSync(go, { force: true });
    const c = child(w.clone(), argv);
    await until(() => fs.existsSync(landed), argv.join(" "));
    c.p.kill("SIGKILL");
    await c.done;
    fs.writeFileSync(go, "");
  };
  const mv = (launch, n, to, task) => ["move", ...BY, "--issue", String(n), "--launch", launch, "--to", to, ...stepArgs(to, n, task)];
  await killed(["reserve", ...BY, "--issue", "1", "--admit", "1", "--launch", A]);
  assert.equal(w.at(A).state, "reserved");
  for (const to of ["claimed", "creating", "parked", "bound", "delivered", "done"]) {
    assert.equal(w.read().open, 1, `the slot is held before ${to}`);
    await killed(mv(A, 1, to, TA));
    assert.equal(w.at(A).state, to);
    refused(w.do(...mv(A, 1, to, TA)), `launch ${A} ${to === "done" ? "(#1, done) is not the active launch of #1 (logged)" : `is ${to}; it cannot become ${to}`}`, `a restarted caller may not act on ${to} again`);
  }
  assert.equal(w.read().open, 0, "an open PR frees the slot");
  await killed(["reserve", ...BY, "--issue", "2", "--admit", "1", "--launch", B]);
  await killed(mv(B, 2, "frozen"));
  assert.equal(w.at(B).state, "frozen");
  refused(w.reserve(3, C, 1), "no slot: 1 open reservation, admit 1", "an unknown outcome keeps its slot");
  await killed(mv(B, 2, "retired"));
  assert.equal(w.at(B).state, "retired");
  assert.equal(w.reserve(3, C, 1).code, 0);
});

test("a push that landed but reported failure is found by its transaction, not applied twice", () => {
  const w = world(), once = path.join(w.dir, "once");
  // Kills receive-pack after the ref update, once: the client sees the connection drop.
  w.hook("post-receive", `if mkdir "${once}" 2>/dev/null; then kill -9 $PPID; fi`);
  const before = w.commits(), pushes = [];
  const real = ledgerRepo({ cwd: w.home });
  const repo = { ...real, push: (sha) => { const r = real.push(sha); pushes.push(r.ok); return r; } };
  const r = transact(repo, parseRequest(["reserve", ...BY, "--issue", "1", "--admit", "1", "--launch", A]), { sleep: () => {} });
  assert.deepEqual(pushes, [false], "one push, and it reported failure");
  assert.equal(r.status, "written");
  assert.equal(w.commits(), before + 1);
  assert.equal(w.at(A).rev, 1);
});

test("a push refused for good, or a remote lost after the push, is UNKNOWN: exit 3 and nothing to act on", () => {
  const w = world();
  w.hook("pre-receive", "exit 1");
  const r = w.reserve(1, A), asked = /UNKNOWN outcome.* --txn (\S+) /.exec(r.out);
  assert.equal(r.code, 3, r.out);
  assert.equal(w.do("status", "--txn", asked[1]).code, 1, "the printed transaction is not on the branch");
  assert.equal(w.commits(), 1);
  fs.rmSync(path.join(w.bare, "hooks", "pre-receive"));

  const real = ledgerRepo({ cwd: w.home });
  const repo = { ...real, push: (sha) => { real.push(sha); fs.renameSync(w.bare, `${w.bare}.gone`); return { ok: false, why: "hung up" }; } };
  const txn = U("d");
  assert.equal(transact(repo, parseRequest(["reserve", ...BY, "--issue", "1", "--admit", "1", "--launch", A]), { txn, sleep: () => {} }).status, "unknown");
  assert.equal(w.do("status").code, 3, "an unreadable remote is an error, not an empty ledger");
  fs.renameSync(`${w.bare}.gone`, w.bare);
  assert.equal(JSON.parse(w.ok("status", "--txn", txn).out.replace("landed: ", "")).launch, A);
  assert.equal(w.do("status", "--txn", U("e")).code, 1);
});

test("a ledger branch deleted under a push is UNKNOWN, never a refusal or a success", () => {
  const drop = (w) => git(w.bare, "update-ref", "-d", `refs/heads/${LEDGER_BRANCH}`);
  const run = (push) => {
    const w = world(), real = ledgerRepo({ cwd: w.home });
    assert.equal(w.reserve(1, A).code, 0);
    return { w, r: transact({ ...real, push: (sha) => push(w, real, sha) }, parseRequest(["reserve", ...BY, "--issue", "2", "--admit", "9", "--launch", B]), { sleep: () => {} }) };
  };
  // It landed, the answer was lost, and then the branch went: a missing branch proves nothing about the push.
  const lost = run((w, real, sha) => { assert.equal(real.push(sha).ok, true); drop(w); return { ok: false, why: "hung up" }; });
  assert.deepEqual([lost.r.status, lost.r.why], ["unknown", `the ${LEDGER_BRANCH} branch is gone after a push (hung up)`]);
  // C landed after B read the tip, then the branch went: git recreates it from B's commit, without C.
  const reborn = run((w, real, sha) => { assert.equal(w.reserve(3, C).code, 0); drop(w); return real.push(sha); });
  assert.equal(reborn.r.status, "unknown");
  assert.deepEqual(reborn.w.read().launches.map((l) => l.launch), [A, B], "C is lost: only the server can prevent this");
});

test("the stale-receipt race: a retired launch's late messages change nothing about its successor", () => {
  const w = world();
  assert.equal(w.reserve(5, A, 1).code, 0);
  walk(w, 5, A, TA, "creating");          // A's task parks, but its reply is delayed
  assert.equal(w.move(5, A, "frozen", "--why", "no receipt").code, 0);
  assert.equal(w.reserve(5, B, 9).code, 1, "a frozen launch still holds the issue");
  assert.equal(w.move(5, A, "retired", "--evidence", ev(5)).code, 0);
  assert.equal(w.reserve(5, B, 1).code, 0);
  walk(w, 5, B, TB, "creating");
  const b = w.at(B);
  assert.equal(b.rev, 3);
  // A's old receipt and a duplicate resume, both at B's own revision.
  for (const [to, ...x] of [["parked"], ["delivered"], ["parked"]]) {
    refused(w.move(5, A, to, "--task", TA, "--rev", String(b.rev), ...x), `launch ${A} (#5, retired) is not the active launch of #5 (${B} is) (logged)`);
  }
  assert.deepEqual(w.at(B), b);
  assert.equal(w.read().open, 1);
  assert.deepEqual(w.read().notes.map((e) => [e.launch, e.to, e.task]), [[A, "parked", TA], [A, "delivered", TA], [A, "parked", TA]]);
  assert.equal(w.at(A).state, "retired");
  // A's task under B's name is refused too, and B goes on to its own PR.
  refused(w.move(5, B, "parked", "--task", TA), `task ${TA} belongs to launch ${A} (logged)`);
  assert.equal(w.move(5, B, "parked", "--task", TB).code, 0);
  refused(w.move(5, B, "bound", "--task", TA), `launch ${B} has task ${TB}, not ${TA} (logged)`);
  for (const to of ["bound", "delivered", "done"]) assert.equal(w.move(5, B, to, ...stepArgs(to, 5, TB)).code, 0);
  assert.equal(w.at(B).pr, 77);
  // Once B is done, its own late message is history as well.
  refused(w.move(5, B, "delivered", "--task", TB), `launch ${B} (#5, done) is not the active launch of #5 (logged)`);
});

test("a delayed receipt before retirement binds only its own active launch; a used UUID never returns", () => {
  const w = world();
  w.reserve(1, A); w.reserve(2, B);
  walk(w, 1, A, TA, "creating"); walk(w, 2, B, TB, "creating");
  refused(w.move(2, A, "parked", "--task", TA), `launch ${A} (#1, creating) is not the active launch of #2 (${B} is) (logged)`, "wrong issue");
  assert.equal(w.move(1, A, "parked", "--task", TA).code, 0);
  refused(w.move(2, B, "parked", "--task", TA), `task ${TA} belongs to launch ${A} (logged)`);
  assert.equal(w.at(B).state, "creating");
  // Frozen: the receipt is kept as evidence and applied to nothing.
  w.move(2, B, "frozen", "--why", "no receipt");
  refused(w.move(2, B, "parked", "--task", TB), `launch ${B} is frozen; it cannot become parked (logged)`);
  assert.equal(w.read().notes.at(-1).task, TB);
  w.move(2, B, "retired", "--evidence", ev(2));
  for (const n of [2, 3]) refused(w.reserve(n, B), `launch ${B} was already used; a launch UUID is used once`);
  refused(w.reserve(4, A), `launch ${A} was already used; a launch UUID is used once`);
  refused(w.move(9, C, "claimed"), `launch ${C} was never reserved`);
});

test("a missing ledger is refused, init creates it once, and a damaged one is an error", () => {
  const w = world({ init: false });
  refused(w.reserve(1, A), NOBRANCH);
  refused(w.do("status"), NOBRANCH);
  w.ok("init", ...BY);
  refused(w.do("init", ...BY), "claude/codex-admission-ledger already exists");
  assert.equal(w.commits(), 1);
  const real = ledgerRepo({ cwd: w.home }), tip = real.tip();
  real.push(real.commit(tip, `${real.text(tip)}not json\n`, "damage"));
  says(w.reserve(1, A), 3, "codex-admission: ledger.jsonl line 2: not JSON");
});

test("a write touches no branch, tag, index, file or FETCH_HEAD of the checkout", () => {
  const w = world(), c = w.clone();
  fs.writeFileSync(path.join(c, "f"), "x"); commitAll(c, "f");
  const snap = () => [git(c, "for-each-ref", "refs/heads", "refs/tags"), git(c, "status", "--porcelain"), git(c, "rev-parse", "HEAD"), fs.readdirSync(c).join(), fs.existsSync(path.join(c, ".git/FETCH_HEAD"))];
  const before = snap();
  assert.equal(w.run(c, "reserve", ...BY, "--issue", "1", "--admit", "1").code, 0);
  assert.deepEqual(snap(), before);
  assert.equal(git(w.bare, "ls-tree", "--name-only", LEDGER_BRANCH), LEDGER_FILE);
});

test("the state machine: one step forward, frozen from any open state, retired only from frozen", () => {
  const legal = STATES.flatMap((f) => STATES.filter((t) => canMove(f, t)).map((t) => `${f}>${t}`));
  assert.deepEqual(legal.sort(), ["reserved>claimed", "claimed>creating", "creating>parked", "parked>bound", "bound>delivered", "delivered>done",
    ...["reserved", "claimed", "creating", "parked", "bound", "delivered"].map((s) => `${s}>frozen`), "frozen>retired"].sort());
  const init = '{"txn":"0","type":"init","v":1}\n', res = (txn, launch, issue) => `${JSON.stringify({ txn, type: "reserve", issue, launch })}\n`;
  for (const [text, re] of [
    ["", /line 1/],
    [res("1", A, 1), /init must be the first/],
    [init + res("1", A, 1) + res("1", B, 2), /repeated txn/],
    [init + res("1", A, 1) + res("2", B, 1), /two open launches/],
    [`${init}${res("1", A, 1)}{"txn":"2","type":"move","issue":1,"launch":"${A}","to":"done"}\n`, /illegal move/],
  ]) assert.throws(() => fold(text), re);
});

test("arguments: each state's proof is required, UUIDs are lower-case, a flag of another command is refused", () => {
  const w = world({ init: false });
  const mv = (...x) => ["move", ...BY, "--issue", "1", "--launch", A, "--to", ...x];
  refused(w.do(...mv("retired", "--evidence", ev(1))), NOBRANCH, "well-formed, so it reaches the branch");
  for (const [argv, why] of [
    [mv("parked"), "--to parked needs --task"],
    [mv("done"), "--to done needs --pr"],
    [mv("frozen"), "--to frozen needs --why"],
    [mv("retired", "--evidence", ev(2)), "--to retired needs --evidence: a comment on #1 that shows the task is parked or never started"],
    [mv("reserved"), "--to must be one of claimed, creating, parked, bound, delivered, done, frozen, retired"],
    [["move", ...BY, "--issue", "1", "--launch", A.toUpperCase(), "--to", "claimed"], "--launch must be a lower-case UUID"],
    [["reserve", ...BY, "--issue", "1"], "--admit is required"],
    [["reserve", ...BY, "--issue", "1", "--admit", "-1"], "--admit needs a value"],
    [["reserve", "--issue", "1", "--admit", "1"], "--by must be <host>:<id>"],
    [["init", ...BY, "--admit", "1"], "init: unknown flag --admit"],
    [["status", "--remote", "-x"], "--remote needs a value"],
    [["status", "14153"], "unexpected argument 14153"],
    [["prune"], "unknown command prune"],
  ]) says(w.do(...argv), 1, `codex-admission: ${why}`, argv.join(" "));
});

test("a changed admission snapshot refuses a new reservation even with room", () => {
  const w = world(), repo = ledgerRepo({ cwd: w.home }), expectedTip = repo.tip();
  assert.equal(w.reserve(5, A).code, 0);
  const res = transact(repo, { cmd: "reserve", by: "codex:test", issue: 6, launch: B, admit: 4, expectedTip });
  assert.equal(res.status, "refused");
  assert.equal(res.why, "ledger changed since admission read");
  assert.equal(w.read().open, 1);
});

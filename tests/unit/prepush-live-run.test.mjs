// prepush-live-run — the warn-only pre-push notice (#6557 P5): a READY PR whose ci.yml run on the replaced head is
// still running. Pure fixtures and a stub API: no network, and every path is a notice or silence, never a failure.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { liveRunNotice, lookup, LIVE_STATES, holdOf, boardHold, boardHoldRead, holdNotice, trainCars, trainNotice } from "../../tools/ci/prepush-live-run.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

const SHA = "a".repeat(40), OTHER = "b".repeat(40);
const run = (over) => ({ id: 1, head_sha: SHA, event: "pull_request", status: "in_progress", html_url: "https://x/runs/1", ...over });
const READY = { number: 42, draft: false };

test("a ready PR with a live pull_request run on the replaced head gets the notice", () => {
  const n = liveRunNotice({ pr: READY, runs: [run()], sha: SHA });
  assert.equal(/NOTICE — PR #42 is READY/.test(n) && /in_progress https:\/\/x\/runs\/1/.test(n) && /push goes ahead/.test(n), true, n);
  for (const status of LIVE_STATES) assert.notEqual(liveRunNotice({ pr: READY, runs: [run({ status })], sha: SHA }), null, status);
});

test("silence: a draft, no PR, a finished run, another sha, or a non-PR event", () => {
  assert.equal(liveRunNotice({ pr: { ...READY, draft: true }, runs: [run()], sha: SHA }), null);
  assert.equal(liveRunNotice({ pr: null, runs: [run()], sha: SHA }), null);
  assert.equal(liveRunNotice({ pr: READY, runs: [run({ status: "completed" })], sha: SHA }), null);
  assert.equal(liveRunNotice({ pr: READY, runs: [run({ head_sha: OTHER })], sha: SHA }), null);
  assert.equal(liveRunNotice({ pr: READY, runs: [run({ event: "workflow_dispatch" })], sha: SHA }), null);
  assert.equal(liveRunNotice({ pr: READY, runs: [], sha: SHA }), null);
});

test("lookup: asks for the branch's open PR, then ci.yml runs on the sha; an API error is silence", () => {
  const asked = [];
  const get = (p) => {
    asked.push(p);
    if (p.startsWith("pulls?state=open&head=")) return { json: [READY] };
    if (p.startsWith("pulls?")) return { json: [] };
    return { json: { workflow_runs: [run()] } };
  };
  assert.notEqual(lookup("claude/x", SHA, { get }), null);
  assert.equal(asked[0].includes(encodeURIComponent("brycejmurrin:claude/x")) && asked[1].includes(`head_sha=${SHA}`), true, asked.join(" "));
  assert.equal(lookup("claude/x", SHA, { get: () => ({ error: "no token" }) }), null);
  assert.equal(lookup("claude/x", SHA, { get: (p) => (p.startsWith("pulls?state=open&head=") ? { json: [READY] } : { error: "500" }) }), null);
  let calls = 0;
  assert.equal(lookup("claude/x", SHA, { get: () => { calls++; return { json: [{ ...READY, draft: true }] }; } }), null);
  assert.equal(calls, 1, "a draft PR needs no runs lookup");
});

test("the CLI exits 0 and prints nothing when skipped or given a bad sha", () => {
  const tool = path.resolve("tools/ci/prepush-live-run.mjs");
  for (const [args, env] of [[["--branch", "x", "--sha", SHA], { APEX_PREPUSH_NOTICE: "0" }], [["--branch", "x", "--sha", "nope"], {}], [[], {}]]) {
    const r = spawnSync(process.execPath, [tool, ...args], { encoding: "utf8", env: { ...cleanEnv(), ...env } });
    assert.equal(r.status === 0 && r.stdout === "" && r.stderr === "", true, `${args.join(" ")}: ${r.status} ${r.stderr}`);
  }
});

// Host parity G2 (#7854): the Board's HOLD ALL marker and a train car's branch are notices too, never blocks.
const c = (id, body) => ({ id, body, html_url: `https://x/1780#issuecomment-${id}` });
test("holdOf: the newest hold-all:/hold-lifted: marker decides; other comments do not", () => {
  assert.equal(holdOf([c(1, "hold-all: stop"), c(2, "tip-red: x")]).id, 1);
  assert.equal(holdOf([c(1, "hold-all: stop"), c(2, "hold-lifted: go"), c(3, "note")]), null);
  assert.equal(holdOf([c(1, "hold-lifted: go"), c(2, " Hold-All: again")]).id, 2);
  assert.equal(holdOf([c(1, "a hold-all: quoted mid-line")]), null);
  assert.equal(holdOf([]), null);
  assert.match(holdNotice(c(9, "hold-all: since 21:34Z\nmore")), /HOLD ALL stands on the Board \(#1780\): https:\/\/x\/1780#issuecomment-9\n  hold-all: since 21:34Z\n.*push goes ahead/);
  assert.equal(holdNotice(null), null);
});

test("boardHold: reads the newest page (and the one before a near-empty page); an API error is null", () => {
  const pages = { 1: Array.from({ length: 100 }, (_, i) => c(i, i === 98 ? "hold-all: x" : "n")), 2: [c(100, "n")] };
  const asked = [];
  const get = (p) => { asked.push(p); if (p === "issues/1780") return { json: { comments: 101 } }; return { json: pages[Number(/&page=(\d+)/.exec(p)[1])] }; };
  assert.equal(boardHold({ get }).id, 98);
  assert.deepEqual(asked.slice(1).map((p) => /&page=(\d+)/.exec(p)[1]), ["2", "1"]);
  assert.equal(boardHold({ get: () => ({ error: "no token" }) }), null);
});

// #15019 R11: a failed Board GET is its own state; only a read Board with no standing marker is "no hold".
test("boardHoldRead: a failed issue or page GET is unread, never no-hold", () => {
  assert.deepEqual(boardHoldRead({ get: () => ({ error: "no token" }) }), { hold: null, unread: "issue #1780: no token" });
  assert.deepEqual(boardHoldRead({ get: () => ({ json: {} }) }), { hold: null, unread: "issue #1780: no comment count" });
  const pageFails = (p) => (p === "issues/1780" ? { json: { comments: 7 } } : { error: "HTTP 502" });
  assert.deepEqual(boardHoldRead({ get: pageFails }), { hold: null, unread: "comments page 1: HTTP 502" });
  const prevFails = (p) => (p === "issues/1780" ? { json: { comments: 101 } } : /&page=2$/.test(p) ? { json: [c(100, "n")] } : { error: "HTTP 502" });
  assert.deepEqual(boardHoldRead({ get: prevFails }), { hold: null, unread: "comments page 1: HTTP 502" });
  assert.deepEqual(boardHoldRead({ get: (p) => (p === "issues/1780" ? { json: { comments: 0 } } : { error: "unasked" }) }), { hold: null, unread: null });
  const held = boardHoldRead({ get: (p) => (p === "issues/1780" ? { json: { comments: 1 } } : { json: [c(4, "hold-all: x")] }) });
  assert.deepEqual([held.hold.id, held.unread], [4, null]);
  assert.equal(boardHold({ get: pageFails }), null, "the pre-push notice stays warn-only");
});

// #16364 item 1: a standing hold-all: older than the two-page tail must be found, or the read is unread.
test("boardHoldRead: a hold-all older than two pages is found, never no-hold", () => {
  const pages = {
    1: [c(1, "hold-all: standing"), ...Array.from({ length: 99 }, (_, i) => c(i + 2, "n"))],
    2: Array.from({ length: 100 }, (_, i) => c(102 + i, "n")),
    3: Array.from({ length: 100 }, (_, i) => c(202 + i, "n")),
  };
  const asked = [];
  const get = (p) => {
    asked.push(p);
    if (p === "issues/1780") return { json: { comments: 300 } };
    return { json: pages[Number(/&page=(\d+)/.exec(p)[1])] };
  };
  const r = boardHoldRead({ get });
  assert.equal(r.unread, null);
  assert.equal(r.hold?.id, 1);
  assert.equal(asked.some((p) => /&page=1$/.test(p)), true, asked.join(" "));
});

test("boardHoldRead: a newer hold-lifted on the last page wins over an older hold-all", () => {
  const pages = {
    1: [c(1, "hold-all: standing"), ...Array.from({ length: 99 }, (_, i) => c(i + 2, "n"))],
    2: Array.from({ length: 100 }, (_, i) => c(102 + i, "n")),
    3: [c(202, "hold-lifted: go"), ...Array.from({ length: 99 }, (_, i) => c(203 + i, "n"))],
  };
  const get = (p) => (p === "issues/1780" ? { json: { comments: 300 } } : { json: pages[Number(/&page=(\d+)/.exec(p)[1])] });
  const r = boardHoldRead({ get });
  assert.equal(r.unread, null);
  assert.equal(r.hold, null);
});

test("boardHoldRead: a walk past BOARD_HOLD_PAGES with no marker is unread, never no-hold", () => {
  const get = (p) => {
    if (p === "issues/1780") return { json: { comments: 5001 } };
    const page = Number(/&page=(\d+)/.exec(p)[1]);
    return { json: Array.from({ length: 100 }, (_, i) => c(page * 100 + i, "n")) };
  };
  const r = boardHoldRead({ get });
  assert.equal(r.hold, null);
  assert.equal(r.unread, "comments: 5001 on #1780, read pages 2-51 only");
});

test("trainCars and trainNotice: a car of an open train/ PR gets the notice; the -on<N> stack base is no car", () => {
  assert.deepEqual(trainCars("train/20261201T2237-8048-8067-on8088"), [8048, 8067]);
  assert.deepEqual(trainCars("claude/x-8048"), []);
  const pulls = [{ number: 8089, head: { ref: "train/20261201T2237-8048-8067-on8088" } }];
  assert.match(trainNotice({ pr: { number: 8067 }, pulls }), /PR #8067 is a car of open train #8089/);
  assert.equal(trainNotice({ pr: { number: 8088 }, pulls }), null);
  const get = (p) => (p.startsWith("pulls?state=open&head=") ? { json: [{ ...READY, number: 8067 }] } : p.startsWith("pulls?") ? { json: pulls } : { json: { workflow_runs: [] } });
  assert.match(lookup("claude/x", SHA, { get }), /car of open train #8089/);
});

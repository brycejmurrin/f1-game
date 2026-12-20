// retro-stats (#8584 R2) — the four retro measurements on fixtures: a faked git for the sync merge-tree replay, a saved
// Actions jobs page for queue waits, a saved boarding file (the `--save` shape) for train boarding gaps, and a hand-built
// list_events page for the transcript tallies. Pure functions plus one CLI run on the offline fixture; under a second.
import "../helpers/git-fixture-env.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pct, dur, landingMerge, isSync, replay, conflictReplay, renderConflicts, queueWaits, renderQueue, boardingGaps, renderBoarding,
  fetchBoarding, transcriptStats, cleanPrefix, readShareLine, parseArgs, deployRefLag, staleRefMessage,
  storeAdd, storeRecords, storeNeed, renderStoreList, packBody, parsePack, storePull, fetchComments, PACK_MAX, cardNames, agentSpawns, agentRows, renderAgents } from "../../tools/ci/retro-stats.mjs";
import { DEPLOY } from "../../tools/ci/github-api.mjs";
import { ROOT } from "../helpers/root.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { gitIn, initRepo, commitAll } from "../helpers/git-fixture-env.mjs";
import { nodeRun } from "../helpers/node-run.mjs";

const FIX = path.join(ROOT, "tests/unit/fixtures/retro-stats");
const json = (f) => JSON.parse(fs.readFileSync(path.join(FIX, f), "utf8"));

test("pct is nearest-rank; dur picks s, m or h", () => {
  assert.equal(pct([5, 1, 3, 2, 4], 50), 3);
  assert.equal(pct([5, 1, 3, 2, 4], 90), 5);
  assert.equal(pct([], 90), 0);
  assert.deepEqual([dur(42), dur(300), dur(5400)], ["42s", "5m", "1.5h"]);
});

test("merge subjects: a landing merge names its PR, a train is not a car, a sync is the deploy branch merged in", () => {
  assert.deepEqual(landingMerge("Merge pull request #9321 from brycejmurrin/claude/build-props-lamps-9285"), { pr: 9321, ref: "claude/build-props-lamps-9285", train: false });
  assert.equal(landingMerge("Merge pull request #9396 from brycejmurrin/train/20261208T1452-9394").train, true);
  assert.equal(landingMerge("Merge branch 'x'"), null);
  assert.ok(isSync("Merge remote-tracking branch 'origin/claude/f1-game-project-26h3ng' into claude/x-1"));
  assert.ok(isSync("Merge branch 'claude/f1-game-project-26h3ng' into claude/x-1"));
  assert.ok(!isSync("Merge branch 'claude/other' into claude/x-1"));
});

// A faked git: the deploy log has one solo PR (two syncs: one conflicted, one clean), one train merge (skipped) and one
// PR that never synced. merge-tree exits 1 with the conflicted paths after the tree id, 0 when clean.
const SYNC = "Merge remote-tracking branch 'origin/claude/f1-game-project-26h3ng' into claude/a-1";
function fakeGit(args) {
  const [cmd] = args;
  if (cmd === "log" && args[1] === "origin/claude/f1-game-project-26h3ng") return { status: 0, stdout: [
    "m1 t0 a9\tMerge pull request #11 from o/claude/a-1",
    "m2 t0 tr\tMerge pull request #12 from o/train/20261208T1200-11",
    "m3 t0 b9\tMerge pull request #13 from o/claude/b-2",
    "s9 a1 t1\t" + SYNC].join("\n") };
  if (cmd === "log" && args[1] === "t0..a9") return { status: 0, stdout: [`s1 a1 t1\t${SYNC}\t# Conflicts:`, `s2 a2 t2\t${SYNC}\t`, "s3 a3 a4\tMerge branch 'topic'\t"].join("\n") };
  if (cmd === "log") return { status: 0, stdout: "" };
  if (cmd === "merge-tree") return args.includes("a1") ? { status: 1, stdout: "treeid\nsw.js\ndocs/ARCHITECTURE.md\n" } : { status: 0, stdout: "treeid\n" };
  return { status: 128, stdout: "", stderr: "unexpected" };
}

test("conflicts: every sync of a landed PR is replayed with merge-tree; trains and non-sync merges are skipped", () => {
  const prs = conflictReplay({ git: fakeGit });
  assert.deepEqual(prs.map((p) => [p.pr, p.syncs.length]), [[11, 2], [13, 0]]);
  assert.deepEqual(prs[0].syncs.map((s) => [s.sha, s.clean, s.recorded]), [["s1", false, true], ["s2", true, false]]);
  assert.deepEqual(prs[0].syncs[0].files, ["sw.js", "docs/ARCHITECTURE.md"]);
  assert.equal(renderConflicts(prs), "#11 syncs 2 · conflicted 1 (sw.js, docs/ARCHITECTURE.md)\n"
    + "= conflicts 2 PRs landed · 1 synced · 2 syncs: 1 conflicted, 1 clean (a clean sync was not needed for the merge itself)");
  assert.equal(replay("x", "y", () => ({ status: 128 })).error, "merge-tree exit 128");
  assert.throws(() => conflictReplay({ git: () => ({ status: 128, stderr: "bad ref" }) }), /git log .* failed: bad ref/);
});

test("queue: wait = started_at - created_at per job, by job name without its matrix suffix; unstarted jobs drop", () => {
  const w = queueWaits(json("jobs.json").jobs);
  assert.deepEqual(w.map((x) => [x.name, x.wait]), [["fast", 30], ["fast", 300], ["gate", 1200]]);
  assert.equal(renderQueue(w), "gate: 1 jobs · p50 20m · p90 20m · max 20m\nfast: 2 jobs · p50 30s · p90 5m · max 5m\n"
    + "= queue 3 jobs in 2 runs · p50 5m · p90 20m · max 20m");
});

test("boarding: the latest land at or before the first train carrying the car; a re-land after a train counts from the re-land", () => {
  const data = json("boarding.json");
  const g = boardingGaps(data);
  assert.deepEqual(g.gaps.map((x) => [x.pr, x.train, x.gap]), [[9314, 9381, 15960], [9328, 9381, 13380], [9333, 9390, 1440]]);
  assert.deepEqual(g.unmatched, [9321, 9400], "9321 landed after its only train; 9400 has no land");
  assert.equal(renderBoarding(g, data.trains.length).split("\n").at(-1), "= boarding 3 cars over 3 trains · p50 3.7h · p90 4.4h · max 4.4h · 2 with no land-then-train pair (#9321 #9400)");
});

test("boarding --since fetches train manifests and each car's land events (faked REST)", () => {
  const sha = "a".repeat(40);
  const body = `x <!-- merge-train ${JSON.stringify({ base: sha, cars: [{ pr: 7, head: sha }, { pr: 8, head: sha }] })} -->`;
  const calls = [];
  const get = (p) => {
    calls.push(p);
    if (p.startsWith("pulls")) return { json: [
      { number: 20, created_at: "2026-12-08T12:00:00Z", head: { ref: "train/x" }, body },
      { number: 19, created_at: "2026-12-08T11:00:00Z", head: { ref: "claude/y" }, body: "" },
      { number: 18, created_at: "2026-12-07T01:00:00Z", head: { ref: "train/old" }, body }] };
    return { json: [{ event: "labeled", label: { name: "land" }, created_at: "2026-12-08T11:30:00Z" }, { event: "labeled", label: { name: "claimed" }, created_at: "2026-12-08T09:00:00Z" }] };
  };
  const d = fetchBoarding("2026-12-08T00:00:00Z", get);
  assert.deepEqual(d.trains, [{ pr: 20, created_at: "2026-12-08T12:00:00Z", cars: [7, 8] }]);
  assert.deepEqual(d.lands, { 7: ["2026-12-08T11:30:00Z"], 8: ["2026-12-08T11:30:00Z"] });
  assert.equal(calls.filter((c) => c.startsWith("pulls")).length, 1, "a short page ends the listing");
  assert.throws(() => fetchBoarding("x", () => ({ error: "HTTP 502" })), /pulls page 1: HTTP 502/);
});

test("transcripts: one summary line, five tallies and the waits line; inline get_session fields refuse another session's page", () => {
  const ev = (s, k, body) => ({ created_at: `2026-12-08T10:00:0${s}Z`, [k]: { uuid: `r${s}`, internal_anthropic_catchall: body } });
  const events = [
    ev(1, "user", { message: { role: "user", content: "retro please" } }),
    ev(2, "assistant", { message: { content: [{ type: "tool_use", id: "c1", name: "Bash", input: { command: "grep -rn x js" } }] } }),
    ev(3, "assistant", { message: { content: [{ type: "tool_use", id: "c2", name: "Skill", input: { skill: "retro" } }] } }),
    ev(4, "result", { subtype: "success", num_turns: 2, duration_ms: 1000, total_cost_usd: 0.4 }),
  ];
  const page = JSON.stringify({ ccr: { data: events, has_more: false } });
  const s = transcriptStats([page]);
  assert.equal(s.lines.length, 7);
  assert.equal(s.lines[6], "= waits 0 gaps ≥ 3m · total 0m");
  assert.deepEqual(s.lines[0].split(" | ").slice(0, 2), ["retro please", "$0.40"]);
  assert.equal(s.lines[1], "= tools 2 calls: Bash×1 Skill×1");
  assert.equal(s.lines[2], "= bash 1 calls: grep×1");
  assert.equal(s.lines[4], "= skills 1 calls: retro×1");
  const wrong = transcriptStats([page], { created: "2026-12-08T11:00:00Z", updated: "2026-12-08T12:00:00Z" });
  assert.equal(wrong.misattributed.filter((w) => w.startsWith("4 event(s) before the session was created")).length, 1);
  // R14: a raw control character (\u0007) inside a string no longer crashes the reader.
  const bell = String.fromCharCode(7), belled = page.replace("retro please", `retro ${bell}please`);
  assert.ok(belled.includes(bell));
  assert.equal(transcriptStats([belled]).lines[0].split(" | ")[1], "$0.40");
  assert.ok(transcriptStats([page], { created: "2026-12-08T09:00:00Z", updated: "2026-12-08T11:00:00Z", cost: 1 }).lines);
  const foreign = { created_at: "2026-12-08T08:00:00Z", user: { message: { role: "user", content: "other session" } } };
  const mixed = JSON.stringify({ ccr: { data: [foreign, ...events], has_more: false } });
  const salvaged = transcriptStats([mixed], { created: "2026-12-08T09:00:00Z", updated: "2026-12-08T11:00:00Z" });
  assert.ok(salvaged.lines);
  assert.equal(salvaged.lines[4], "= skills 1 calls: retro×1");
});

test("transcripts: a later page that is another session's keeps the clean prefix and reports the read share (#13081 A-R11)", () => {
  const ev = (iso, k, body, u) => ({ created_at: iso, [k]: { uuid: u, internal_anthropic_catchall: body } });
  const mine = [
    ev("2026-12-08T10:00:01Z", "user", { message: { role: "user", content: "newest" } }, "m1"),
    ev("2026-12-08T10:00:02Z", "assistant", { message: { content: [{ type: "tool_use", id: "c1", name: "Bash", input: { command: "ls" } }] } }, "m2"),
  ];
  const older = [ev("2026-12-08T09:30:00Z", "user", { message: { role: "user", content: "older, still mine" } }, "m0")];
  // An archived session's later page carrying another runtime session's events inside this session's span: no
  // drop-and-continue salvage applies (two runtime ids), so the read stops at that page.
  const A = "11111111-1111-4111-8111-111111111111", B = "22222222-2222-4222-8222-222222222222";
  for (const e of [...mine, ...older]) e[Object.keys(e).find((k) => k !== "created_at")].internal_anthropic_catchall.session_id = A;
  const foreign = [ev("2026-12-08T09:10:00Z", "user", { session_id: B, message: { role: "user", content: "someone else" } }, "f1"),
    ev("2026-12-08T09:10:05Z", "user", { session_id: B, message: { role: "user", content: "someone else 2" } }, "f2")];
  const page = (data) => JSON.stringify({ ccr: { data, has_more: true } });
  const meta = { created: "2026-12-08T09:00:00Z", updated: "2026-12-08T11:00:00Z" };
  const p = cleanPrefix([mine, older, foreign], { created_at: meta.created, updated_at: meta.updated });
  assert.deepEqual([p.read, p.total, p.readEvents, p.totalEvents], [2, 3, 3, 5]);
  assert.equal(p.why[0], "2 runtime session ids in the pages");
  const line = readShareLine(p);
  assert.equal(line, "= read 2/3 pages · 3/5 events (60%) — PARTIAL: page 3 is not this session's (2 runtime session ids in the pages); the clean prefix is reported");
  const s = transcriptStats([page(mine), page(older), page(foreign)], meta);
  assert.equal(s.misattributed, undefined, "a clean first page is read, not refused");
  assert.equal(s.lines.at(-1), line);
  assert.equal(readShareLine(cleanPrefix([mine], { created_at: meta.created, updated_at: meta.updated })), "= read 1/1 pages · 2/2 events (100%)");
  // Not even the first page is the session's: still refused (exit 3 at the CLI).
  const stale = [ev("2026-12-01T08:00:00Z", "user", { message: { role: "user", content: "a week before" } }, "s1")];
  assert.equal(transcriptStats([page(stale), page(mine)], meta).misattributed[0], "1 event(s) before the session was created (2026-12-08T09:00:00Z)");
});

test("CLI: usage errors exit 2; boarding --from reads the fixture offline", () => {
  assert.throws(() => parseArgs(["nope"]), /unknown subcommand nope/);
  assert.throws(() => parseArgs(["queue"]), /queue takes saved jobs pages/);
  assert.throws(() => parseArgs(["boarding"]), /--since <iso> or --from/);
  assert.throws(() => parseArgs(["transcripts", "p", "--created", "x"]), /go together/);
  assert.throws(() => parseArgs(["conflicts", "--sinse", "x"]), /unknown flag --sinse/);
  assert.equal(parseArgs([]).help, true);
  const r = spawnSync(process.execPath, ["tools/ci/retro-stats.mjs", "boarding", "--from", path.join(FIX, "boarding.json")], { cwd: ROOT, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.split("\n").filter((l) => l.startsWith("#9314 ")).join("|"), "#9314 land 06:32Z → train #9381 10:58Z: 4.4h");
  const bad = spawnSync(process.execPath, ["tools/ci/retro-stats.mjs", "queue"], { cwd: ROOT, encoding: "utf8" });
  assert.equal(bad.status, 2);
});

test("conflicts: a local origin/<deploy> that lags its remote is refused naming the fetch, never a silent 0 (#9551 m2)", () => {
  const tmp = mkTmpDir("retro-stats-lag-");
  const bare = path.join(tmp, "remote.git"), work = path.join(tmp, "work");
  fs.mkdirSync(bare); fs.mkdirSync(work);
  gitIn(bare)("init", "-q", "--bare");
  const g = initRepo(work, { branch: DEPLOY });
  g("remote", "add", "origin", bare);
  fs.writeFileSync(path.join(work, "f.txt"), "1"); commitAll(work, "one");
  g("push", "-q", "origin", DEPLOY);
  g("fetch", "-q", "origin", DEPLOY);
  assert.equal(deployRefLag({ cwd: work }).stale, false);
  // The remote moves on; the local origin/<deploy> is not fetched.
  fs.writeFileSync(path.join(work, "f.txt"), "2"); commitAll(work, "two");
  g("push", "-q", "origin", `HEAD:refs/heads/${DEPLOY}`);
  g("update-ref", `refs/remotes/origin/${DEPLOY}`, "HEAD~1");
  const lag = deployRefLag({ cwd: work });
  const sha = (rev) => g("rev-parse", rev).trim();
  assert.deepEqual(lag, { local: sha("HEAD~1"), remote: sha("HEAD"), stale: true });
  // The message names both shas and the exact fetch (the first backticked command), then the --ref way out.
  const msg = staleRefMessage(lag);
  assert.equal(msg.split("`")[1], `git fetch origin ${DEPLOY}`);
  assert.equal(msg.split(" ").filter((w) => w === lag.local.slice(0, 8) || w === "--ref").length, 2, msg);
  const cli = (...args) => nodeRun(path.join(ROOT, "tools/ci/retro-stats.mjs"), ["conflicts", ...args], {}, { cwd: work });
  const refused = cli();
  assert.equal(refused.status, 1, refused.stdout + refused.stderr);
  assert.equal(refused.stderr, `${msg}\n`);
  assert.equal(refused.stdout, "", "a refused replay prints no = conflicts line");
  // An explicit --ref is the caller's choice: no check, the replay runs (two plain commits: no PR landed).
  const pinned = cli("--ref", "HEAD");
  assert.equal(pinned.status, 0, pinned.stderr);
  assert.equal(pinned.stdout, `${renderConflicts([])}\n`);
  // An unreadable remote: unknown, so the caller warns instead of refusing.
  g("remote", "set-url", "origin", path.join(tmp, "missing.git"));
  assert.equal(deployRefLag({ cwd: work }).stale, null);
});

// Retro #13401 B2/A5: the retro's waits line (transcriptStats) classifies a saved page's catchall PR wake as pr-wake.
test("transcriptStats: a saved page's queued_notification PR wake counts as pr-wake, not other", async () => {
  const fs = await import("node:fs");
  const page = fs.readFileSync(new URL("../fixtures/session-transcript/waits-wake-page.json", import.meta.url), "utf8");
  const waits = transcriptStats([page]).lines.join("\n").split("\n").find((l) => l.startsWith("= waits"));
  assert.equal(waits, "= waits 2 gaps ≥ 3m · total 22m · pr-wake 1 (12m) · message 1 (10m)", "no gap is other");
});

// ---- store (D-089 R3): one transcript read per window, on a fixture store under artifacts/tmp ----
const storeEv = (sec, k, body) => ({ created_at: `2026-12-08T10:00:0${sec}Z`, [k]: { uuid: `r${sec}`, internal_anthropic_catchall: body } });
const STORE_PAGE = JSON.stringify({ ccr: { has_more: false, data: [
  storeEv(1, "user", { message: { role: "user", content: "fix #1" } }),
  storeEv(2, "assistant", { message: { content: [{ type: "tool_use", id: "c1", name: "Bash", input: { command: "git status" } }] } }),
  storeEv(3, "result", { subtype: "success", num_turns: 1, duration_ms: 1000, total_cost_usd: 1.5 }),
] } });
const META = { created: "2026-12-08T09:00:00Z", updated: "2026-12-08T11:00:00Z", cost: 1.5 };
const W = "2026-12-08T09Z-48h";
const fixtureStore = () => {
  const root = mkTmpDir("retro-store-");
  storeAdd({ root, window: W, session: "session_aaaaaa01", texts: [STORE_PAGE], meta: META, now: () => new Date("2026-12-09T00:00:00Z") });
  return root;
};

test("store add: reads a session's pages once into <window>/<session>.json; a repeat refuses, --force re-reads; a foreign page is UNREAD", () => {
  const root = fixtureStore();
  const [r] = storeRecords(root, W);
  assert.deepEqual([r.session, r.window, r.pages, r.cost, r.unread], ["session_aaaaaa01", W, 1, 1.5, null]);
  assert.equal(r.lines.at(-1), "= read 1/1 pages · 3/3 events (100%)");
  assert.ok(fs.existsSync(path.join(root, W, "session_aaaaaa01.json")));
  assert.throws(() => storeAdd({ root, window: W, session: "session_aaaaaa01", texts: [STORE_PAGE], meta: META }), /already in the store .*--force/);
  assert.equal(storeAdd({ root, window: W, session: "session_aaaaaa01", texts: [STORE_PAGE], meta: META, force: true }).session, "session_aaaaaa01");
  const late = storeAdd({ root, window: W, session: "session_bbbbbb02", texts: [STORE_PAGE], meta: { created: "2026-12-08T11:00:00Z", updated: "2026-12-08T12:00:00Z" } });
  assert.equal(late.unread[0], "3 event(s) before the session was created (2026-12-08T11:00:00Z)");
  assert.throws(() => storeAdd({ root, window: "../escape", session: "session_aaaaaa01", texts: [STORE_PAGE] }), /--window takes a slug/);
  assert.throws(() => storeAdd({ root, window: W, session: "nope", texts: [STORE_PAGE] }), /--session/);
});

test("store list: every digest in the window, an UNREAD session named, one total line", () => {
  const root = fixtureStore();
  storeAdd({ root, window: W, session: "session_bbbbbb02", texts: [STORE_PAGE], meta: { created: "2026-12-08T11:00:00Z", updated: "2026-12-08T12:00:00Z" } });
  const text = renderStoreList(W, storeRecords(root, W)).split("\n");
  assert.equal(text[0], "session_aaaaaa01 (1/1 pages 100%)");
  assert.equal(text[2], "  = tools 1 calls: Bash×1");
  assert.equal(text.at(-2).split(" — ")[0], "session_bbbbbb02 UNREAD");
  assert.equal(text.at(-1), `= store ${W} 2 sessions · 1 unread · $1.50 given`);
  assert.deepEqual(storeRecords(root, "empty-window"), []);
});

test("store need: only the sessions with no record yet get a reader", () => {
  const root = fixtureStore();
  assert.deepEqual(storeNeed({ root, window: W, sessions: ["session_aaaaaa01", "session_cccccc03", "session_cccccc03"] }),
    { need: ["session_cccccc03"], have: ["session_aaaaaa01"] });
});

test("store pack: one comment body under the limit; the block round-trips through parsePack", () => {
  const root = fixtureStore();
  const recs = storeRecords(root, W);
  const body = packBody(W, recs);
  assert.ok(body.length < PACK_MAX);
  assert.equal(body.split(" Restore")[0], `retro-store ${W}: 1 session digests (0 unread).`);
  assert.deepEqual(body.split("\n").slice(-5, -2), ["```retro-store", `window: ${W}`, "sessions: 1"]);
  assert.deepEqual(parsePack(body), { window: W, records: recs });
  assert.equal(parsePack("no block here"), null);
  const big = Array.from({ length: 400 }, (_, i) => ({ ...recs[0], session: `session_x${i}`, lines: [crypto.randomBytes(200).toString("hex")] }));
  assert.throws(() => packBody(W, big), /over 60000: split the window/);
});

test("store pull: restores a window from the retro issue's comments; a local record as new is kept, another login's pack skipped", () => {
  const src = fixtureStore();
  const body = packBody(W, storeRecords(src, W));
  const pages = { 1: [{ user: { login: "someone-else" }, body }, { user: { login: "brycejmurrin" }, body: "measuring" }, { user: { login: "brycejmurrin" }, body }] };
  const comments = fetchComments(13999, (u) => ({ json: pages[Number(/&page=(\d+)/.exec(u)[1])] || [] }));
  assert.equal(comments.length, 3);
  const dst = mkTmpDir("retro-pull-");
  assert.deepEqual(storePull({ root: dst, window: W, comments }), { added: 1, kept: 0, packs: 1 });
  assert.deepEqual(storeRecords(dst, W), storeRecords(src, W));
  assert.deepEqual(storePull({ root: dst, window: W, comments }), { added: 0, kept: 1, packs: 1 });
  assert.equal(storePull({ root: dst, window: "other-window", comments }).packs, 0);
  assert.throws(() => fetchComments(1, () => ({ error: "HTTP 404" })), /comments of #1 page 1: HTTP 404/);
});

test("store CLI: usage refusals, then add → need → pack → pull --from offline", () => {
  assert.throws(() => parseArgs(["store", "zap", "--window", W]), /store takes add \| list/);
  assert.throws(() => parseArgs(["store", "list"]), /takes --window/);
  assert.throws(() => parseArgs(["store", "need", "--window", W]), /session ids/);
  assert.throws(() => parseArgs(["store", "pull", "--window", W]), /--issue <n> or --from/);
  assert.equal(parseArgs(["store", "add", "--window", W, "--session", "session_aaaaaa01", "p.txt", "--force"]).files[0], "p.txt");
  const root = mkTmpDir("retro-cli-"), page = path.join(root, "p.txt");
  fs.writeFileSync(page, STORE_PAGE);
  const run = (...a) => nodeRun("tools/ci/retro-stats.mjs", ["store", ...a, "--window", W, "--store", root]);
  assert.equal(run("add", "--session", "session_aaaaaa01", page).stdout.trim().split("\n").at(-1), `= store add session_aaaaaa01 in ${W}: 1 pages`);
  assert.equal(run("need", "session_aaaaaa01", "session_dddddd04").stdout, `session_dddddd04\n= need 1 of 2 sessions in ${W} (have 1)\n`);
  const packed = run("pack", "--out", path.join(root, "pack.md"));
  assert.equal(packed.status, 0);
  const dst = mkTmpDir("retro-cli2-");
  const pulled = nodeRun("tools/ci/retro-stats.mjs", ["store", "pull", "--window", W, "--from", path.join(root, "pack.md"), "--store", dst]);
  assert.equal(pulled.stdout.trim(), `= pull ${W} 1 pack(s): 1 added, 0 kept (local and as new)`);
});

// #13551 J7a: spawns per agent card over a window, every card in .claude/agents/ listed (0 included). by_type is
// cumulative per session (J6), so a session counts its max inside the window less its max before it.
test("agents: one row per card in .claude/agents/ with its windowed spawn count, 0-spawn cards included", () => {
  const res = (iso, sid, by_type) => ({ created_at: iso, result: { uuid: iso + sid, internal_anthropic_catchall: { session_id: sid,
    subtype: "success", num_turns: 2, duration_ms: 1000, total_cost_usd: 0.1, subagent_stats: { spawned: 1, completed: 1, failed: 0, by_type } } } });
  const A = "aaaaaaaa-0000-0000-0000-000000000001", B = "bbbbbbbb-0000-0000-0000-000000000002";
  const pages = [
    [res("2026-12-10T10:00:00Z", A, { "code-hunter": 1 }), res("2026-12-12T10:00:00Z", A, { "code-hunter": 3 }), res("2026-12-12T11:00:00Z", A, { "code-hunter": 3 })],
    [res("2026-12-13T10:00:00Z", B, { "code-hunter": 2, "general-purpose": 1 })],
    [res("2026-12-13T12:00:00Z", B, { "code-hunter": 2, "general-purpose": 1, "finding-verifier": 4 })],   // B's older page
    [{ created_at: "2026-12-13T12:00:00Z", user: { message: { content: "no results here" } } }],
  ];
  const a = agentSpawns(pages, { since: "2026-12-11T00:00:00Z" });
  assert.deepEqual(a.by, { "code-hunter": 4, "general-purpose": 1, "finding-verifier": 4 }, "A: 3 less the 1 before the window; B: one session over two pages");
  assert.equal(a.sessions, 3);
  assert.equal(a.active, 2);
  assert.deepEqual(agentSpawns(pages).by, { "code-hunter": 5, "general-purpose": 1, "finding-verifier": 4 }, "no window: each session's max");
  const cards = cardNames();
  const onDisk = fs.readdirSync(path.join(ROOT, ".claude/agents")).filter((f) => f.endsWith(".md") && f !== "README.md");
  assert.equal(cards.length, onDisk.length);
  assert.deepEqual(["code-hunter", "finding-verifier", "worker"].filter((c) => cards.indexOf(c) >= 0), ["code-hunter", "finding-verifier", "worker"]);
  const rows = agentRows(a, cards);
  assert.deepEqual(rows.filter((r) => r.card).map((r) => r.name).sort(), [...cards].sort(), "every card has a row");
  assert.deepEqual(rows.slice(0, 2).map((r) => [r.name, r.spawns]), [["code-hunter", 4], ["finding-verifier", 4]]);
  assert.equal(rows.find((r) => r.name === "worker").spawns, 0);
  assert.deepEqual(rows.at(-1), { name: "general-purpose", spawns: 1, card: false });
  const text = renderAgents(rows, a, "2026-12-11T00:00:00.000Z").split("\n");
  assert.equal(text.length, cards.length + 2);
  assert.equal(text.find((l) => l.startsWith("worker:")), "worker: 0");
  assert.equal(text.at(-2), "general-purpose: 1 (not a card)");
  assert.equal(text.at(-1), `= agents ${cards.length} cards · 9 spawns over 3 sessions (2 spawned any) since 2026-12-11T00:00:00.000Z · ${cards.length - 2} cards at 0`);
});

test("agents CLI: saved pages and a --cards dir print a row per card; no pages or a bad --since is usage", () => {
  const dir = mkTmpDir("retro-agents-");
  fs.mkdirSync(path.join(dir, "cards"));
  fs.writeFileSync(path.join(dir, "cards", "alpha.md"), "---\nname: alpha\ndescription: x\n---\nbody\n");
  fs.writeFileSync(path.join(dir, "cards", "beta.md"), "no frontmatter\n");
  fs.writeFileSync(path.join(dir, "cards", "README.md"), "index\n");
  const ev = { created_at: "2026-12-14T00:00:00Z", result: { internal_anthropic_catchall: { subagent_stats: { by_type: { alpha: 2 } } } } };
  fs.writeFileSync(path.join(dir, "p.txt"), JSON.stringify({ ccr: { data: [ev, ev], has_more: false } }));
  const run = nodeRun("tools/ci/retro-stats.mjs", ["agents", path.join(dir, "p.txt"), "--since", "2026-12-11", "--cards", path.join(dir, "cards")]);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, "alpha: 2\nbeta: 0\n= agents 2 cards · 2 spawns over 1 sessions (1 spawned any) since 2026-12-11T00:00:00.000Z · 1 cards at 0\n");
  assert.equal(nodeRun("tools/ci/retro-stats.mjs", ["agents"]).status, 2);
  assert.equal(nodeRun("tools/ci/retro-stats.mjs", ["agents", "x.txt", "--since", "yesterday"]).status, 2);
});

// #14039 m1: what CI catches — merged PRs tagged `caught:ci <group>` per CPU-s that group's jobs spent.
import { caughtGroups, jobGroup, catchRows, renderCatches, fetchCaught } from "../../tools/ci/retro-stats.mjs";

const CATCH_DATA = {
  prs: [
    { number: 101, body: "Goal\n- caught:ci tooling-fast, test:physics\n" },
    { number: 102, body: "caught:ci physics" },
  ],
  jobs: [
    { name: "node (tooling-fast)", started_at: "2026-12-01T00:00:00Z", completed_at: "2026-12-01T00:10:00Z" },
    { name: "browser (physics)", started_at: "2026-12-01T00:00:00Z", completed_at: "2026-12-01T00:05:00Z" },
    { name: "browser (ui)", started_at: "2026-12-01T00:00:00Z", completed_at: "2026-12-01T00:20:00Z" },
    { name: "browser (ui)", started_at: "2026-12-01T00:00:00Z" },
  ],
};

test("#14039 m1: caughtGroups reads the tag lines; jobGroup reads the trailing parentheses", () => {
  assert.deepEqual(caughtGroups(CATCH_DATA.prs[0].body), ["tooling-fast", "physics"]);
  assert.deepEqual(caughtGroups("caught: nothing here\ncaught:cix x"), []);
  assert.deepEqual([jobGroup("node (tooling-fast)"), jobGroup("Guards"), jobGroup("a (b) (Test:UI)")], ["tooling-fast", "guards", "ui"]);
});

test("#14039 m1: catchRows counts catches per group per CPU-s, best rate first", () => {
  const rows = catchRows(CATCH_DATA);
  assert.deepEqual(rows.map((r) => [r.group, r.catches, r.cpu, r.jobs, r.perKcpu]), [
    ["physics", 2, 300, 1, 6.667], ["tooling-fast", 1, 600, 1, 1.667], ["ui", 0, 1200, 1, 0]]);
  const text = renderCatches(rows, 2).split("\n");
  assert.equal(text[0], "physics: 2 caught · 300 CPU-s over 1 jobs · 6.667/kCPU-s (#101 #102)");
  assert.equal(text.at(-1), "= catches 3 over 2 PRs · 3 groups · 2100 CPU-s · 1 groups caught nothing");
  assert.equal(catchRows({ prs: [{ number: 1, body: "caught:ci gate" }] })[0].perKcpu, null, "a tagged group no job ran has no rate");
});

test("#14039 m1: fetchCaught keeps merged tagged PRs since the window", () => {
  const get = () => ({ json: [
    { number: 1, merged_at: "2026-12-02T00:00:00Z", updated_at: "2026-12-02T00:00:00Z", body: "caught:ci ui" },
    { number: 2, merged_at: null, updated_at: "2026-12-02T00:00:00Z", body: "caught:ci ui" },
    { number: 3, merged_at: "2026-12-02T00:00:00Z", updated_at: "2026-12-02T00:00:00Z", body: "no tag" },
    { number: 4, merged_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-01T00:00:00Z", body: "caught:ci ui" },
  ] });
  assert.deepEqual(fetchCaught("2026-12-01T00:00:00Z", get).map((p) => p.number), [1]);
});

test("#14039 m1: `retro-stats.mjs catches --from` prints rows offline", () => {
  const dir = mkTmpDir("retro-catches-");
  const f = path.join(dir, "catches.json");
  fs.writeFileSync(f, JSON.stringify(CATCH_DATA));
  const r = nodeRun(path.join(ROOT, "tools/ci/retro-stats.mjs"), ["catches", "--from", f]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split("\n"), renderCatches(catchRows(CATCH_DATA), 2).split("\n"));
  let err = "";
  try { parseArgs(["catches"]); } catch (e) { err = e.message; }
  assert.equal(err, "catches takes --since <iso> or --from <saved file>");
});

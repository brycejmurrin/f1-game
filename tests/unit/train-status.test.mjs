// tools/ci/train-status.mjs (#8055 S3): the open or last train PR, its cars (merge-train's own manifest reader), the
// CI tally and gate on its head, land.yml's screen job and its `= merge-train` result line. Fixture API, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { main, tally, resultLines, trainOf } from "../../tools/ci/train-status.mjs";
import { renderManifest } from "../../tools/ci/merge-train.mjs";

const sha = (c) => c.repeat(40);
const manifest = renderManifest({ base: sha("b"), cars: [{ pr: 11, head: sha("1"), ref: "a" }, { pr: 12, head: sha("2"), ref: "b" }] });
const OPEN = { number: 90, state: "open", head: { ref: "train/20261201T1932-11-12", sha: sha("9") }, body: `Goal\n${manifest}`, html_url: "u90" };
const CLOSED = { number: 80, state: "closed", closed_at: "2026-12-01T18:00:00Z", merged_at: null, head: { ref: "train/20261201T1700-11", sha: sha("8") },
  body: `${renderManifest({ base: sha("c"), cars: [{ pr: 11, head: sha("1"), ref: "a" }] })}\n<!-- merge-train-result {"outcome":"red","why":"CI failure on the train head"} -->` };

function fixture({ open = [OPEN] } = {}) {
  const calls = [];
  const request = (p) => {
    calls.push(p);
    if (p.startsWith("pulls?state=open")) return { json: [{ number: 5, head: { ref: "claude/x" } }, ...open] };
    if (p.startsWith("pulls?state=closed")) return { json: [{ number: 6, head: { ref: "train-next/abc" }, closed_at: "2026-12-01T19:00:00Z" }, CLOSED] };
    if (p === "pulls/80") return { json: CLOSED };
    if (p === "pulls/5") return { json: { number: 5, head: { ref: "claude/x" } } };
    if (p.startsWith("commits/") && p.includes("/check-runs")) return { json: { check_runs: [
      { status: "completed", conclusion: "success" }, { status: "completed", conclusion: "failure" },
      { status: "completed", conclusion: "skipped" }, { status: "in_progress", conclusion: null }] } };
    if (p.startsWith("commits/") && p.endsWith("/status")) return { json: { statuses: [{ context: "ci", state: "success" }, { context: "gate", state: "pending", description: "= merge-gate waiting — ci=WAIT" }] } };
    if (p.includes("runs?event=schedule")) return { json: { workflow_runs: [{ id: 2, event: "schedule", created_at: "2026-12-01T19:40:00Z" }] } };
    if (p.includes("runs?event=push")) return { json: { workflow_runs: [{ id: 1, event: "push", created_at: "2026-12-01T19:30:00Z", html_url: "r1" }] } };
    if (p === "actions/runs/2/jobs?per_page=100") return { json: { jobs: [{ id: 21, name: "merge train screen", status: "completed", conclusion: "skipped" }] } };
    if (p === "actions/runs/1/jobs?per_page=100") return { json: { jobs: [{ id: 12, name: "merge train", status: "completed", conclusion: "success" },
      { id: 11, name: "merge train screen", status: "completed", conclusion: "success" }, { id: 13, name: "resolve", status: "completed", conclusion: "success" }] } };
    return { error: `HTTP 404 ${p}` };
  };
  const logs = (id) => id === 11 ? "2026-12-01T19:31:00.1Z noise\n2026-12-01T19:33:00.2Z = merge-train screen — 2 of 2 car(s) green on the fold onto bbbbbbbbbbbb; cars=#11,#12\n"
    : "2026-12-01T19:34:00.0Z = merge-train opened #90 — rebuilt #11 #12 (fresh)\n";
  return { calls, request, logs };
}

test("the open train: cars, CI tally, gate and the screen result line (Done-when 3)", () => {
  const { request, logs } = fixture(), out = [];
  assert.equal(main([], { log: (l) => out.push(l), request, logs }), 0);
  // The newer schedule run skipped its screen job, so the push run is the one reported.
  assert.deepEqual(out.join("\n").split("\n"), [
    "train #90 [running] train/20261201T1932-11-12 head 99999999 base bbbbbbbb",
    "cars (2): #11@11111111 #12@22222222",
    "CI on head: 4 check run(s) — 1 success, 1 failed, 1 skipped, 1 running",
    "gate: pending — = merge-gate waiting — ci=WAIT",
    "newest screen run (not tied to this train): land.yml run 1 (push, 2026-12-01T19:30:00Z) r1",
    "  merge train screen: success",
    "    = merge-train screen — 2 of 2 car(s) green on the fold onto bbbbbbbbbbbb; cars=#11,#12",
    "  merge train: success",
    "    = merge-train opened #90 — rebuilt #11 #12 (fresh)",
  ]);
});

test("--last reads the closed train and its close reason; train-next/ is not a train; --json keys", () => {
  const { request, logs } = fixture(), out = [];
  assert.equal(main(["--last", "--json"], { log: (l) => out.push(l), request, logs }), 0);
  const d = JSON.parse(out.join("\n"));
  assert.deepEqual(Object.keys(d), ["train", "ci", "gate", "screen"]);
  assert.equal(d.train.number, 80);
  assert.equal(d.train.outcome, "red");
  assert.equal(d.train.why, "CI failure on the train head");
  assert.deepEqual(d.train.cars, [{ pr: 11, head: sha("1") }]);
  const none = fixture({ open: [] }), o2 = [];
  main([], { log: (l) => o2.push(l), request: none.request, logs: none.logs });
  assert.equal(o2[0].split("\n")[0], `train #80 [red] train/20261201T1700-11 head 88888888 base cccccccc · closed 2026-12-01T18:00:00Z`, "no open train: the newest closed one");
});

test("pure readers and usage", () => {
  assert.deepEqual(tally([]), { total: 0, success: 0, failure: 0, skipped: 0, running: 0, other: 0 });
  assert.deepEqual(resultLines("x\n2026Z = merge-train waiting — y\n= ci ok"), ["= merge-train waiting — y"]);
  assert.equal(trainOf({ ...OPEN, state: "closed", merged_at: "t" }).outcome, "merged");
  const { request, logs } = fixture(), log = () => {};
  assert.equal(main(["--pr", "5"], { log, request, logs }), 3, "not a train PR");
  assert.equal(main(["--pr", "x"], { log }), 2);
  assert.equal(main(["--pr", "80", "--last"], { log }), 2);
  assert.equal(main([], { log, request: () => ({ error: "HTTP 401" }), logs }), 3);
});

test("red train probes match the manifest and failed specs, with a green control before inspection", () => {
  const base = sha("b"), at = "2026-12-01T18:00:00Z", failed = ["tests/specs/title-fit.spec.js"];
  const cars = trainOf(OPEN).cars, probe = { base, at, specs: failed, cars };
  const title = `base-run ${base} train #90`;
  const runs = ["", " car #11", " car #12"].map((suffix, i) => ({
    display_title: title + suffix, id: 70 + i, run_attempt: 1, created_at: at, status: "completed", conclusion: i === 1 ? "failure" : "success"
  }));
  function read(mark, list = runs, json = true) {
    const f = fixture(), out = [];
    const request = (path) => {
      if (path === "pulls/90") return { json: { ...OPEN, state: "closed", closed_at: CLOSED.closed_at,
        body: manifest + "\n<!-- merge-train-result " + JSON.stringify({ outcome: "red", failed, ...mark }) + " -->" } };
      if (path.startsWith("actions/workflows/base-run.yml/runs?")) return list ? { json: { workflow_runs: list } } : { error: "offline" };
      return f.request(path);
    };
    assert.equal(main(json ? ["90", "--json"] : ["90"], { request, logs: f.logs, log: (s) => out.push(s) }), 0);
    return json ? JSON.parse(out[0]).train.probes : out[0];
  }
  const summary = read({ probe });
  assert.equal(summary.state, "inspect");
  assert.deepEqual(summary.cars[0], { ...cars[0], run: 71, attempt: 1, state: "failure" });
  assert.equal(read({ probe }, runs, false).split("\n").find((l) => l.startsWith("probes ")),
    "probes [inspect] base success run 70 #11@11111111 failure run 71 #12@22222222 success run 72");
  assert.equal(read({ probe }, runs.map((r) => ({ ...r, created_at: "2026-12-01T19:00:00Z" }))).state, "inconclusive");
  const retried = runs.map((r) => ({ ...r, conclusion: "success", run_attempt: r.id === 71 ? 2 : 1 }));
  assert.equal(read({ probe }, retried).state, "inconclusive");
  assert.equal(read({ probe }, retried, false).split("\n").find((l) => l.startsWith("probes ")),
    "probes [inconclusive] base success run 70 #11@11111111 success run 71 attempt 2 #12@22222222 success run 72");
  assert.equal(read({ probe }, null).state, "unread");
  assert.equal(read({ probe }, runs.slice(1)).state, "inconclusive");
  assert.equal(read({ probe }, [...runs, runs[1]]).cars[0].state, "ambiguous");
  assert.equal(read({ probe }, [{ ...runs[0], conclusion: "failure" }, ...runs.slice(1)]).state, "inconclusive");
  assert.equal(read({ probe }, runs.map((r) => ({ ...r, conclusion: "success" }))).state, "all-pass");
  assert.equal(read({ probe: { ...probe, specs: ["tests/specs/ui-scale.spec.js"] } }).state, "mismatch");
  assert.equal(read({ probe: { ...probe, cars: [cars[0], { pr: 12, head: sha("a") }] } }).state, "mismatch");
  assert.deepEqual(read({ unitProbe: { base, at, culprits: [cars[0]] } }), { state: "recorded-unit", cars: [cars[0]] });
});

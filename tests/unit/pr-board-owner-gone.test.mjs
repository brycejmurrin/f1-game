// pr-board OWNER-GONE (#8019 C1): an open PR whose Hand-off owner session is archived, absent from the saved
// list_sessions pages, or none is flagged for the PR sentinel's watch. Rows are evaluate()'s shape (owner without the
// until-time); session rows are the list_sessions shape measured 2026-12-01 (`session_status: SESSION_STATUS_ARCHIVED`).
import test from "node:test";
import assert from "node:assert/strict";
import { ownerGone, ownerGoneLines, evaluate } from "../../tools/ci/pr-board.mjs";

const S = (id, status) => ({ id, session_status: `SESSION_STATUS_${status}` });
const SESSIONS = [S("session_017Live0001", "RUNNING"), S("session_017Gone0001", "ARCHIVED"), { id: "session_017Gone0002", status: "archived" }];

test("ownerGone: archived, missing and none are flagged; live and other hosts are not", () => {
  const rows = [
    { number: 8005, owner: "cloud:session_017Gone0001" },
    { number: 7971, owner: "landing claude:session_017Gone0002" },
    { number: 7999, owner: "cloud:session_017Never0001" },
    { number: 7991, owner: "-" },
    { number: 7987, owner: "none" },
    { number: 7955, owner: "released cloud:session_017Live0001" },
    { number: 8010, owner: "cloud:session_017Live0001" },
    { number: 8012, owner: "cursor:bc-1234" },
  ];
  const gone = ownerGone(rows, SESSIONS);
  assert.deepEqual(gone.map((g) => [g.number, g.why]), [[8005, "archived"], [7971, "archived"], [7999, "missing"], [7991, "none"], [7987, "none"], [7955, "none"]]);
  assert.equal(ownerGoneLines(gone)[0], "OWNER-GONE #8005 cloud:session_017Gone0001 (archived) → WATCH #8005");
});

test("ownerGone reads the owner evaluate() takes from a real Hand-off block", () => {
  const body = "## Plan\n- [ ] land: x\n\n```handoff\nhead: abc\nowner: cloud:session_017Gone0001 until 2026-12-01T20:00:00Z\nnext: land\n```";
  const { rows } = evaluate([{ pr: { number: 8005, title: "t", body, draft: false, labels: [{ name: "land" }], head: { sha: "a".repeat(40), ref: "b" } }, runs: [], checks: [], jobs: [], statuses: [], comments: [] }], { now: Date.parse("2026-12-01T18:00:00Z") });
  assert.equal(rows[0].owner, "cloud:session_017Gone0001");
  assert.deepEqual(ownerGone(rows, SESSIONS).map((g) => g.why), ["archived"]);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { boardActs, sentDrafts, main } from "../../tools/ci/sentinel-reconcile.mjs";

const rows = [
  { number: 1, sha: "aaaaaaaa11", ownerless: true, ci: "passed" },
  { number: 2, sha: "bbbbbbbb22", ownerless: false, owner: "cloud:session_x" },
  { number: 3, sha: "cccccccc33", ownerless: null, ownerlessDraft: "archived", ci: "failed" },
  { number: 4, sha: "dddddddd44", ownerless: null },
  { number: 5, sha: "eeeeeeee55", ownerless: true },
];

test("boardActs: subscribe, hand back, report a draft once per head, leave null rows", () => {
  const acts = boardActs(rows, new Set([2, 4, 5]), new Set());
  assert.deepEqual(acts.map((a) => a.line), ["LIST #1 aaaaaaaa ci=passed", "SENTINEL #2 handed to cloud:session_x",
    "SENTINEL #3 cccccccc: ownerless draft (owner archived) ci=failed"]);
  assert.deepEqual(boardActs(rows, new Set([2]), sentDrafts("#3 cccccccc\n")).map((a) => a.act), ["LIST", "UNWATCH", "LIST"]);
});

test("#16030 R3: SUBSCRIBE only a train or a running CI; every other new row is still listed", () => {
  const row = (number, ci, branch = "claude/x") => ({ number, sha: "ffffffff00", ownerless: true, ci, branch });
  const board = [row(1, "success"), row(2, "queued"), row(3, "in_progress"), row(4, "failure"), row(5, "success", "train/20261231-1"), row(6)];
  assert.deepEqual(boardActs(board).map((a) => `${a.act} #${a.number}`),
    ["LIST #1", "SUBSCRIBE #2", "SUBSCRIBE #3", "LIST #4", "SUBSCRIBE #5", "LIST #6"]);
});

test("--board reads files only", async () => {
  const files = { "b.json": JSON.stringify({ rows: rows.map((r) => ({ ...r, ownerGone: null })) }), "w.txt": "#2 bbbbbbbb\n#5\n" };
  const out = [];
  const code = await main(["--board", "b.json", "--watch-file", "w.txt", "--drafts", "none.txt"], { log: (l) => out.push(l),
    request: () => { throw new Error("no API"); }, readFile: (f) => { if (!(f in files)) throw Object.assign(new Error("x"), { code: "ENOENT" }); return files[f]; } });
  assert.equal(code, 0);
  assert.equal(out.at(-1), "= board 3 act(s) over 5 rows, 2 watched");
});

// tools/ci/verify-paths.mjs (#13524 PR 4): OK / MISSING (did you mean), path:line, index.html script index.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPath, formatRow, main, parseCite, scriptIndex } from "../../tools/ci/verify-paths.mjs";
import { ROOT } from "../helpers/root.mjs";
import fs from "node:fs";
import path from "node:path";

const has = (text, needle) => String(text).split(needle).length > 1;

test("parseCite strips path:line and path:start-end", () => {
  assert.deepEqual(parseCite("tools/ci/gh-body.mjs:12"), { raw: "tools/ci/gh-body.mjs:12", file: "tools/ci/gh-body.mjs", line: 12, end: 12 });
  assert.equal(parseCite("index.html:3-5").end, 5);
});

test("an existing path is OK; a typo is MISSING with did-you-mean; a bad line is MISSING", () => {
  const ok = checkPath("tools/ci/gh-body.mjs");
  assert.equal(ok.status, "OK");
  assert.equal(formatRow(ok), "OK tools/ci/gh-body.mjs");
  const typo = ["tools/ci/gh-bod", "mjs"].join(".");
  const miss = checkPath(typo);
  assert.equal(miss.status, "MISSING");
  assert.equal(miss.didYouMean.filter((p) => p === "tools/ci/gh-body.mjs").length, 1);
  assert.equal(has(formatRow(miss), `MISSING ${typo} (did you mean:`), true);
  const badLine = checkPath(["tools/ci/gh-body.mjs", "999999"].join(":"));
  assert.equal(badLine.status, "MISSING");
  assert.equal(has(badLine.reason, "outside"), true);
});

test("index.html lists a numbered script index; --scripts prints it", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const scripts = scriptIndex(html);
  assert.equal(scripts.length > 0, true);
  assert.equal(scripts[0].index, 0);
  const row = checkPath(scripts[0].src);
  assert.equal(row.status, "OK");
  assert.equal(row.scriptIndex, 0);
  const out = [];
  assert.equal(main(["--scripts"], { log: (l) => out.push(l) }), 0);
  const text = out.join("\n");
  assert.equal(has(text, "index.html script index:"), true);
  assert.equal(has(text, `0  ${scripts[0].src}`), true);
});

test("main --help and unknown flags", () => {
  const out = [];
  assert.equal(main(["--help"], { log: (l) => out.push(l) }), 0);
  assert.equal(has(out.join("\n"), "json keys:"), true);
  const err = [];
  assert.equal(main(["--scrpts"], { err: (l) => err.push(l) }), 2);
  assert.equal(has(err.join("\n"), "did you mean --scripts"), true);
});

// tools/ci/lib/arg-hint.mjs (#13524 PR 4): did-you-mean + one-line usage; gh-body --print and pick-tests --changed aliases.
import { test } from "node:test";
import assert from "node:assert/strict";
import { editDistance, suggestFlag, formatUnknownArgument, usageLine } from "../../tools/ci/lib/arg-hint.mjs";
import { main as ghBodyMain } from "../../tools/ci/gh-body.mjs";
import { validateSelectionArgs } from "../../tools/ci/pick-tests.mjs";
import { cli } from "../helpers/validation-cli.mjs";

const has = (text, needle) => String(text).split(needle).length > 1;

test("editDistance and suggestFlag name the nearest known flag", () => {
  assert.equal(editDistance("--pritn", "--print"), 2);
  assert.equal(suggestFlag("--pritn", ["--print", "--pr", "--json"]), "--print");
  assert.equal(suggestFlag("--changd", ["--changed", "--json", "--staged"]), "--changed");
  assert.equal(suggestFlag("--zzzzz", ["--print"]), null);
});

test("formatUnknownArgument keeps the unknown-argument lead-in, did-you-mean, accepts and usage", () => {
  const text = formatUnknownArgument("--pritn", {
    known: ["--print", "--pr"],
    usage: usageLine("node tools/ci/gh-body.mjs", ["--pr", "<n>", "--print"]),
  });
  assert.equal(text.slice(0, 24), "unknown argument --pritn");
  assert.equal(has(text, "did you mean --print"), true);
  assert.equal(has(text, "accepts: --print --pr"), true);
  assert.equal(has(text, "usage: node tools/ci/gh-body.mjs --pr <n> --print"), true);
  const opt = formatUnknownArgument("--changd", { known: ["--changed"], kind: "option" });
  assert.equal(opt.slice(0, 24), "Unknown option: --changd");
  assert.equal(has(opt, "did you mean --changed"), true);
});

test("gh-body --print dumps the body and writes nothing; --pritn names --print", () => {
  const body = "OWNED: tools/ci/gh-body.mjs\n\n## Goal\nprint me\n";
  const out = [];
  const deps = {
    get: (kind, n) => ({ json: { body, number: Number(n) } }),
    patch: () => { throw new Error("print must never PATCH"); },
    log: (l) => out.push(l),
  };
  assert.equal(ghBodyMain(["--pr", "7", "--print"], deps), 0);
  assert.equal(out.join("\n"), body);
  const bad = [];
  assert.equal(ghBodyMain(["--pr", "7", "--pritn"], { ...deps, log: (l) => bad.push(l) }), 1);
  const err = bad.join("\n");
  assert.equal(has(err, "unknown argument --pritn"), true);
  assert.equal(has(err, "did you mean --print"), true);
});

test("pick-tests --changed is an accepted no-op; a typo still exits 2 with did-you-mean", () => {
  assert.doesNotThrow(() => validateSelectionArgs(["--changed"]));
  // Pin one path so this never walks a train-sized merge diff (nodeRun caps at 10 s).
  const ok = cli("tools/ci/pick-tests.mjs", ["--changed", "--json", "tools/ci/pick-tests.mjs"]);
  assert.equal(ok.status, 0, ok.stderr);
  const parsed = JSON.parse(ok.stdout);
  assert.equal(typeof parsed.reason, "string");
  const bad = cli("tools/ci/pick-tests.mjs", ["--changd"]);
  assert.equal(bad.status, 2, bad.stderr);
  assert.equal(has(bad.stderr, "Unknown option: --changd"), true);
  assert.equal(has(bad.stderr, "did you mean --changed"), true);
});

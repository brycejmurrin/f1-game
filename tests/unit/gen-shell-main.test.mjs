// gen-shell main(): one generate() render per run (#11444 G2). Write mode used to render twice
// (stale() rendered, then main rendered again). The generator and root are injected; no real file is touched.
import "../helpers/git-fixture-env.mjs";
import { initRepo } from "../helpers/git-fixture-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { ROOT } from "../../tools/gen/gen-lib.mjs";
import { main, TARGETS } from "../../tools/gen/gen-shell.mjs";
import { TARGET as ROSTER_TARGET } from "../../tools/gen/gen-roster.mjs";

function quiet(fn) {
  const write = process.stdout.write, errWrite = process.stderr.write;
  let out = "";
  process.stdout.write = (t) => { out += t; return true; };
  process.stderr.write = (t) => { out += t; return true; };
  try { return { code: fn(), out }; } finally { process.stdout.write = write; process.stderr.write = errWrite; }
}

test("gen-shell main: a write run renders once and writes every target from that render", () => {
  const d = path.join(ROOT, "artifacts", "tmp");
  fs.mkdirSync(d, { recursive: true });
  const root = fs.mkdtempSync(path.join(d, "gen-shell-main-"));
  try {
    for (const rel of TARGETS) fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    let renders = 0;
    const generate = () => { renders++; return Object.fromEntries(TARGETS.map((rel) => [rel, `${rel} r${renders}\n`])); };
    const r = quiet(() => main([], { generate, root }));
    assert.equal(r.code, 0, r.out);
    assert.equal(renders, 1, "one generate() per write run");
    for (const rel of TARGETS) assert.equal(fs.readFileSync(path.join(root, rel), "utf8"), `${rel} r1\n`);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("gen-shell main --check writes roster under injected root and leaves repo ROOT untouched", () => {
  const d = path.join(ROOT, "artifacts", "tmp");
  fs.mkdirSync(d, { recursive: true });
  const root = fs.mkdtempSync(path.join(d, "gen-shell-check-"));
  const repoRoster = path.join(ROOT, ROSTER_TARGET);
  const before = fs.existsSync(repoRoster) ? fs.readFileSync(repoRoster, "utf8") : null;
  try {
    for (const rel of TARGETS) fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    const files = Object.fromEntries(TARGETS.map((rel) => [rel, `${rel} synthetic\n`]));
    const generate = () => files;
    for (const rel of TARGETS) if (rel !== ROSTER_TARGET) fs.writeFileSync(path.join(root, rel), files[rel]);
    const ok = quiet(() => main(["--check"], { generate, root }));
    assert.equal(ok.code, 0, ok.out);
    assert.equal(fs.readFileSync(path.join(root, ROSTER_TARGET), "utf8"), files[ROSTER_TARGET]);
    assert.equal(fs.existsSync(repoRoster) ? fs.readFileSync(repoRoster, "utf8") : null, before);

    const other = TARGETS.find((rel) => rel !== ROSTER_TARGET);
    fs.writeFileSync(path.join(root, other), "stale\n");
    const stale = quiet(() => main(["--check"], { generate, root }));
    assert.equal(stale.code, 1, stale.out);
    assert.equal(stale.out.split("\n")[0], `${other}: STALE — run \`node tools/gen/gen-shell.mjs\``);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("gen-shell main --check asks git about the injected root, not the repo, whether the roster is tracked", () => {
  const root = mkTmpDir("gen-shell-tracked-");
  const git = initRepo(root);
  const files = Object.fromEntries(TARGETS.map((rel) => [rel, `${rel} synthetic\n`]));
  for (const rel of TARGETS) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), files[rel]);
  }
  const check = () => quiet(() => main(["--check"], { generate: () => files, root }));
  const untracked = check();
  assert.equal(untracked.code, 0, untracked.out);
  git("add", "-f", "--", ROSTER_TARGET);
  const tracked = check();
  assert.equal(tracked.code, 1, tracked.out);
  assert.equal(tracked.out.startsWith(`${ROSTER_TARGET}: tracked by git`), true, tracked.out);
});

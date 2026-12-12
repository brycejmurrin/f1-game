// gen-shell main(): one generate() render per run (#11444 G2). Write mode used to render twice
// (stale() rendered, then main rendered again). The generator and root are injected; no real file is touched.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { ROOT } from "../../tools/gen/gen-lib.mjs";
import { main, TARGETS } from "../../tools/gen/gen-shell.mjs";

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

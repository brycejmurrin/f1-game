// readonly-bash-write-flags — #8360 row 8c: a tool under tools/ that writes through a flag is refused in read-only
// mode: --install-cloud-cwd-shim always, --out / --g-out unless the file is under scratch/ or artifacts/.
// Run: node --test tests/unit/readonly-bash-write-flags.test.mjs   (< 2 s)
import "../helpers/git-fixture-env.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { cleanEnv } from "../helpers/clean-env.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const run = (command) => spawnSync("bash", [path.join(ROOT, "tools/hooks/readonly-bash.sh")], {
  cwd: ROOT, input: JSON.stringify({ tool_name: "Bash", tool_input: { command } }), encoding: "utf8",
  env: cleanEnv({ CLAUDE_PROJECT_DIR: ROOT }) });

test("readonly-bash refuses the write flags of extract-module and lsp-mcp", () => {
  for (const c of ["node tools/check/extract-module.mjs js/game.js 1 9 --out js/core/log.js",
    "node tools/check/extract-module.mjs js/game.js 1 9 --g-out js/g.txt",
    "node tools/check/extract-module.mjs js/game.js 1 9 --out=js/core/log.js",
    "node tools/check/extract-module.mjs js/game.js 1 9 --g-out=/tmp/g.txt",
    "node tools/check/extract-module.mjs js/game.js 1 9 --out",
    "node tools/check/extract-module.mjs js/game.js 1 9 --out scratch/../js/core/log.js",
    "node tools/mcp/lsp-mcp.mjs --install-cloud-cwd-shim",
    "node tools/mcp/lsp-mcp.mjs --install-cloud-cwd-shim=x"]) {
    const r = run(c);
    assert.equal(r.status, 2, `must refuse: ${c}\n${r.stderr}`); // exit 2 = the hook's block, never a crash
  }
});

test("readonly-bash still allows --out into scratch/ or artifacts/ and the read forms of both tools", () => {
  for (const c of ["node tools/check/extract-module.mjs js/game.js 1 9 --out artifacts/tmp/body.js --g-out artifacts/tmp/g.txt",
    "node tools/check/extract-module.mjs js/game.js 1 9 --out=scratch/body.js",
    "node tools/check/extract-module.mjs js/game.js 1 9",
    "node tools/car/audit-parts.mjs --out artifacts/car-survey",
    "node tools/mcp/lsp-mcp.mjs diag js/core/log.js"]) {
    const r = run(c);
    assert.equal(r.status, 0, `must allow: ${c}\n${r.stderr}`);
  }
});

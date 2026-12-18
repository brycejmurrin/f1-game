/* gitignore-secrets.test.mjs — W24 row 9: dotenv files and private keys are
 * ignored, and none is tracked. Asks git itself (check-ignore), not a regex.
 *
 * Run: node --test tests/unit/gitignore-secrets.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";

const git = (...a) => spawnSync("git", a, { cwd: ROOT, encoding: "utf8" });

test("dotenv files, .pem and .key are ignored; .env.example is not", () => {
  for (const f of [".env", ".env.local", "tools/.env.production", "certs/site.pem", "deploy.key"]) {
    assert.equal(git("check-ignore", "-q", "--no-index", f).status, 0, f + " must be ignored");
  }
  assert.equal(git("check-ignore", "-q", "--no-index", ".env.example").status, 1, ".env.example stays committable");
});

test("root-level stray PNGs are ignored; asset PNG paths are not", () => {
  assert.equal(git("check-ignore", "-q", "--no-index", "x.png").status, 0, "root x.png must be ignored");
  assert.equal(git("check-ignore", "-q", "--no-index", "assets/atlases/atlas-arch-albedo.png").status, 1,
    "tracked asset PNG stays committable");
});

test("playwright-mcp server cwd keeps bare screenshot filenames out of repo root (#13148)", () => {
  const sh = readFileSync(path.join(ROOT, "tools/mcp/playwright-mcp.sh"), "utf8");
  assert.notEqual(sh.indexOf('cd "$OUTDIR"'), -1);
});

test("no tracked dotenv or key file", () => {
  const tracked = git("ls-files").stdout.split("\n").filter((f) => /(^|\/)\.env(?!\.example$)|\.(pem|key)$/.test(f));
  assert.deepEqual(tracked, []);
});

/* check-js-types.test.mjs — files that opt in with `// @ts-check` stay type-clean.
 *
 * Runs tools/check/check-js-types.mjs (the repo's local tsc, noEmit; ~0.5 s) and
 * asserts it exits 0, that tsconfig.checkjs.json keeps checkJs off globally (opt-in only),
 * and that the starter files still carry their opt-in marker so a stripped
 * `// @ts-check` cannot make the gate pass vacuously. Rollout:
 * docs/notes/CHECKJS-ROLLOUT-2026-10-18.md. Run: node --test tests/unit/check-js-types.test.mjs */
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const STARTERS = ["wall-end-face", "ai-band", "ai-corridor"].map((n) => `js/physics/${n}.js`);

test("opted-in files type-check cleanly", () => {
  const r = spawnSync(process.execPath, ["tools/check/check-js-types.mjs"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("checkJs stays opt-in and the starters carry the marker", () => {
  const cfg = JSON.parse(readFileSync("tsconfig.checkjs.json", "utf8"));
  assert.equal(cfg.compilerOptions.checkJs, false);
  assert.equal(cfg.compilerOptions.noEmit, true);
  assert.equal(cfg.compilerOptions.noImplicitAny, false);
  assert.equal(cfg.compilerOptions.strictNullChecks, true);
  for (const f of STARTERS) assert.match(readFileSync(f, "utf8"), /^\/\/ @ts-check$/m, f);
});

test("npm run typecheck runs the checkjs project, not only the G-ctx check (#11565 S4.6-1)", () => {
  // Behaviour, not a source pin: the script's steps, split on &&, name the checker that runs `tsc -p tsconfig.checkjs.json`.
  const steps = JSON.parse(readFileSync("package.json", "utf8")).scripts.typecheck.split("&&").map((s) => s.trim());
  assert.deepEqual(steps, ["node tools/check/check-gctx.mjs", "node tools/check/check-js-types.mjs"]);
});

test("check-gctx --help names the full tsc sweep and the --no-tsc escape (#13991)", () => {
  const r = spawnSync(process.execPath, ["tools/check/check-gctx.mjs", "--help"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split("\n");
  assert.equal(lines[2], "--no-tsc   parity leg only (no TypeScript needed)");
  assert.equal(lines[1].endsWith("then runs the full tsc G-reference sweep (~13 s; skipped with a notice when no tsc resolves)."), true);
});

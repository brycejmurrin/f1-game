#!/usr/bin/env node
// owned-registration.mjs — the registration files a brief's OWNED needs when it names a NEW tool or test file.
// @doc New tool/test in OWNED → the registration files the guards demand (hand or generated); `--json`.
// @skill dispatcher
//
//   node tools/ci/owned-registration.mjs <path>… [--json]
//
// Why (#13319, Bryce 2026-12-17 ~20:08Z "fix it now"): 4 of 5 build workers that day (#13303 #13305 #13306 #13308)
// stopped BLOCKED before their first commit, because a new `tools/**` or `tests/unit/*.test.mjs` file must be
// registered in files their issue's `Files (OWNED):` line did not name, and `test:guards` refused the commit. The
// guards and what each demands of a NEW file (measured with a probe tool + unit test through `guards-verdict run`):
//   a tool under tools/ (every tracked file gen-tools-readme's walkTools indexes):
//     tools/README.md                  generated  (gen-tools-readme; tests/unit/generated-docs.test.mjs)
//     docs/agent-output/policies.json  hand       (one tools row; tests/unit/output-surface.test.mjs)
//     docs/agent-output/catalog.json   generated  (gen-output-surface, built on demand)
//   a test file (tests/unit/*.test.{mjs,cjs}, tests/specs/*.spec.js, tests/*.test.*):
//     tests/groups.json                hand       (a group row; prepush-gate-coverage, test-coverage-audit)
//     package.json                     generated  (gen-test-groups' test:* lines)
//   docs/TESTING.md is NOT added: test-coverage-audit's message asks for a row, but no guard checks one for a file
//   (test-groups.test.mjs pins only the group table), and the probe passed without it. A new GROUP needs its row;
//   that is a design choice the issue names, not something a path implies.
// The hand/generated tag reads tools/lib/generated-paths.mjs; a PROTECTED path (merge-gate's isProtectedConfigPath)
// is never added: it comes back in `protected` so the caller says so instead (orch-launch.mjs prep).
// Pure except `trackedFiles` (one `git ls-files`). Exit: 0 ok, 2 usage.
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isGenerated, isBuilt } from "../lib/generated-paths.mjs";
import { isProtectedConfigPath } from "./merge-gate.mjs";
import { strictFlags } from "../lib/cli-args.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** walkTools' skip rule (tools/gen/gen-tools-readme.mjs keeps it inline; owned-registration.test.mjs pins the two
 *  equal over the tracked tree): a `_`-prefixed or `__pycache__` segment, or a README.md. Pure. */
export function isIndexedTool(p) {
  const s = String(p || "");
  if (!s.startsWith("tools/")) return false;
  const rel = s.slice("tools/".length);
  if (!rel || rel.endsWith("/")) return false;
  return !rel.split("/").some((seg) => seg.startsWith("_") || seg === "__pycache__") && path.posix.basename(rel) !== "README.md";
}

/** A test file test-coverage-audit scans (tests/, tests/specs/, tests/unit/). Pure. */
export function isTestFile(p) {
  return /^tests\/(?:(?:unit|specs)\/)?[^/]+\.(?:spec\.js|test\.(?:mjs|cjs))$/.test(String(p || ""));
}

const TOOL_REGS = ["tools/README.md", "docs/agent-output/policies.json", "docs/agent-output/catalog.json"];
const TEST_REGS = ["tests/groups.json", "package.json"];

/** The registry rules: which new files imply which registration paths. Pure data. */
export const RULES = Object.freeze([
  { name: "tool", why: "a new tools/ file needs its index row", match: isIndexedTool, adds: TOOL_REGS },
  { name: "test", why: "a new test file needs a test group", match: isTestFile, adds: TEST_REGS },
]);

/** `hand` or `generated` (a generator's committed output, or a built/on-demand one). Pure. */
export const kindOf = (p) => (isGenerated(p) || isBuilt(p) ? "generated" : "hand");

/** An OWNED entry that names one file (no glob, no trailing slash). Pure. */
const isFileEntry = (p) => !!p && !/[*?[\]{}]/.test(p) && !p.endsWith("/");

/** Tracked repo paths (one `git ls-files`). */
export function trackedFiles(cwd = ROOT) {
  const r = spawnSync("git", ["ls-files", "-z"], { cwd, encoding: "utf8", maxBuffer: 64 << 20 });
  if (r.status !== 0) throw new Error(`git ls-files failed: ${(r.stderr || "").trim()}`);
  return new Set(r.stdout.split("\0").filter(Boolean));
}

/**
 * The registration paths a set of OWNED paths implies. A path is NEW when it is not tracked. Returns
 * { add: [{ path, kind, rule, for }], protected: [{ path, rule, for }], fresh: [new owned paths] }: `add` leaves out
 * what OWNED already names, and holds no PROTECTED path (those go in `protected`). Pure given `tracked`.
 */
export function registrationPaths(owned, { tracked = trackedFiles() } = {}) {
  const has = typeof tracked === "function" ? tracked : (p) => tracked.has(p);
  const list = [...new Set((owned || []).map((p) => String(p).trim().replace(/^\.\//, "")).filter(Boolean))];
  const fresh = list.filter((p) => isFileEntry(p) && !has(p));
  const add = [], prot = [], seen = new Set(list);
  for (const p of fresh) {
    for (const rule of RULES) {
      if (!rule.match(p)) continue;
      for (const reg of rule.adds) {
        if (seen.has(reg)) continue;
        seen.add(reg);
        if (isProtectedConfigPath(reg)) prot.push({ path: reg, rule: rule.name, for: p });
        else add.push({ path: reg, kind: kindOf(reg), rule: rule.name, for: p });
      }
    }
  }
  return { add, protected: prot, fresh };
}

/** An OWNED-line fragment for the added paths: generated ones say so. Pure. */
export function ownedSuffix(add) {
  return add.map((r) => (r.kind === "generated" ? `${r.path} (generator output only: npm run gen)` : r.path)).join(", ");
}

const USAGE = "usage: node tools/ci/owned-registration.mjs <path>… [--json]\n  prints the registration paths a NEW tool or test file in OWNED needs (+REG lines), PROTECTED ones as REG-PROTECTED\n  --json  json keys: add, protected, fresh\nexit: 0 ok, 2 usage";

export function main(argv, { log = console.log, tracked } = {}) {
  // Strict: an unknown --flag exits 2 with the usage (the cli-strict guard: new tools/ci CLIs parse strictly); --help/-h exit 0.
  let code = null;
  const flags = strictFlags(argv, ["--json"], USAGE, { exit: (c) => { code = c; } });
  if (!flags) return code;
  const json = flags.has("--json");
  const paths = argv.filter((a) => a !== "--json");
  if (!paths.length || paths.some((a) => a.startsWith("-"))) {
    log(USAGE);
    return 2;
  }
  const r = registrationPaths(paths, tracked ? { tracked } : undefined);
  if (json) { log(JSON.stringify(r, null, 2)); return 0; }
  for (const a of r.add) log(`+REG ${a.path} (${a.kind}) for ${a.for}`);
  for (const p of r.protected) log(`REG-PROTECTED ${p.path} for ${p.for}: not added; needs Bryce's config-ok`);
  log(`= owned-registration ${r.fresh.length} new, ${r.add.length} added, ${r.protected.length} protected`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) process.exitCode = main(process.argv.slice(2));

#!/usr/bin/env node
// owned-registration.mjs — the registration files a brief's OWNED needs when it names a NEW tool, test or skill file.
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
//     docs/agent-index.json            generated  (gen-agent-index's group file lists; tests/unit/agent-indexes.test.mjs)
//                                                 unit tests and specs alike; a file only in `toolingFast` leaves it be
//     NOT package.json (#14777 probes): its test:* lines are wrappers that name a group, so only a new GROUP moves it
//   a skill (#13333; #13328 blocked twice on these):
//     .agents/skills/<name>            generated  (mirror-skills.sh output only; agent-surface.test.mjs locksteps it)
//     tests/unit/agent-surface.test.mjs hand      (USER_ONLY_SKILLS line only), when the new SKILL.md sets
//                                                 `disable-model-invocation: true`, or is not on disk yet (unknowable)
//   a skill reference (.claude/skills/<skill>/references/<file>.md):
//     .claude/skills/<skill>/SKILL.md  hand       (one link line only; agent-config.test.mjs links every reference)
//   docs/TESTING.md is NOT added: test-coverage-audit's message asks for a row, but no guard checks one for a file
//   (test-groups.test.mjs pins only the group table), and the probe passed without it. A new GROUP needs its row;
//   that is a design choice the issue names, not something a path implies.
// The hand/generated tag reads tools/lib/generated-paths.mjs; a PROTECTED path (merge-gate's isProtectedConfigPath)
// is never added: it comes back in `protected` so the caller says so instead (orch-launch.mjs prep).
// Pure except `trackedFiles` (one `git ls-files`). Exit: 0 ok, 2 usage.
import fs from "node:fs";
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

const SKILL_RE = /^\.claude\/skills\/([^/]+)\/SKILL\.md$/;
const SKILL_REF_RE = /^\.claude\/skills\/([^/]+)\/references\/[^/]+\.md$/;
/** A new skill's SKILL.md, or a new reference file under a skill. Pure. */
export const isSkillFile = (p) => SKILL_RE.test(String(p || ""));
export const isSkillReference = (p) => SKILL_REF_RE.test(String(p || ""));

/** True when a SKILL.md text's frontmatter sets `disable-model-invocation: true`; null text (not on disk) → true,
 *  because a launch-time OWNED names the skill before it is written, and the grant is harmless if unused. Pure. */
export function userOnlySkill(text) {
  if (text == null) return true;
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text))?.[1] || "";
  return /^disable-model-invocation:\s*true\s*$/m.test(fm);
}

const TOOL_REGS = ["tools/README.md", "docs/agent-output/policies.json", "docs/agent-output/catalog.json"];
const TEST_REGS = ["tests/groups.json", "docs/agent-index.json"];

/** The registry rules: which new files imply which registration paths. Pure data. */
export const RULES = Object.freeze([
  { name: "tool", why: "a new tools/ file needs its index row", match: isIndexedTool, adds: TOOL_REGS },
  { name: "test", why: "a new test file needs a test group", match: isTestFile, adds: TEST_REGS },
  { name: "skill-mirror", why: "a new skill needs its Codex mirror link", match: isSkillFile,
    adds: (p) => [{ path: `.agents/skills/${SKILL_RE.exec(p)[1]}`, kind: "generated", note: "mirror-skills.sh output only" }] },
  { name: "skill-user-only", why: "a user-only skill joins the frozen USER_ONLY_SKILLS list", match: isSkillFile,
    adds: (p, { readText }) => (userOnlySkill(readText(p)) ? [{ path: "tests/unit/agent-surface.test.mjs", kind: "hand", note: "USER_ONLY_SKILLS line only" }] : []) },
  { name: "skill-reference", why: "a new skill reference is linked from its SKILL.md", match: isSkillReference,
    adds: (p) => [{ path: `.claude/skills/${SKILL_REF_RE.exec(p)[1]}/SKILL.md`, kind: "hand", note: "one link line only" }] },
]);

/** A rule's additions for one path, as { path, kind?, note? }. Pure given ctx. */
const addsFor = (rule, p, ctx) => (typeof rule.adds === "function" ? rule.adds(p, ctx) : rule.adds).map((a) => (typeof a === "string" ? { path: a } : a));

/** A repo file's text, or null when it is not on disk. */
export function readRepoText(p, cwd = ROOT) {
  try { return fs.readFileSync(path.join(cwd, p), "utf8"); } catch { return null; }
}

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
export function registrationPaths(owned, { tracked = trackedFiles(), readText = readRepoText } = {}) {
  const has = typeof tracked === "function" ? tracked : (p) => tracked.has(p);
  const list = [...new Set((owned || []).map((p) => String(p).trim().replace(/^\.\//, "")).filter(Boolean))];
  const fresh = list.filter((p) => isFileEntry(p) && !has(p));
  const add = [], prot = [], seen = new Set(list);
  for (const p of fresh) {
    for (const rule of RULES) {
      if (!rule.match(p)) continue;
      for (const { path: reg, kind, note } of addsFor(rule, p, { readText })) {
        if (seen.has(reg)) continue;
        seen.add(reg);
        if (isProtectedConfigPath(reg)) prot.push({ path: reg, rule: rule.name, for: p });
        else add.push({ path: reg, kind: kind || kindOf(reg), rule: rule.name, for: p, ...(note ? { note } : {}) });
      }
    }
  }
  return { add, protected: prot, fresh };
}

/** An OWNED-line fragment for the added paths: generated ones say so. Pure. */
export function ownedSuffix(add) {
  return add.map((r) => (r.note ? `${r.path} (${r.note})` : r.kind === "generated" ? `${r.path} (generator output only: npm run gen)` : r.path)).join(", ");
}

const USAGE = "usage: node tools/ci/owned-registration.mjs <path>… [--json]\n  prints the registration paths a NEW tool or test file in OWNED needs (+REG lines), PROTECTED ones as REG-PROTECTED\n  --json  json keys: add, protected, fresh\nexit: 0 ok, 2 usage";

export function main(argv, { log = console.log, tracked, readText } = {}) {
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
  const r = registrationPaths(paths, { ...(tracked ? { tracked } : {}), ...(readText ? { readText } : {}) });
  if (json) { log(JSON.stringify(r, null, 2)); return 0; }
  for (const a of r.add) log(`+REG ${a.path} (${a.kind}${a.note ? `: ${a.note}` : ""}) for ${a.for}`);
  for (const p of r.protected) log(`REG-PROTECTED ${p.path} for ${p.for}: not added; needs Bryce's config-ok`);
  log(`= owned-registration ${r.fresh.length} new, ${r.add.length} added, ${r.protected.length} protected`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) process.exitCode = main(process.argv.slice(2));

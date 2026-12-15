#!/usr/bin/env node
// @doc Build the Codex F1 Dev Tools package from base + overlay; --check verifies it, --pull takes Codex edits back.
/* The repository keeps ONE copy of each shared file. plugins/f1-dev-tools/ is the
 * base (the skills-only repository package); plugins/f1-dev-tools/variants/codex/
 * is the overlay that turns it into Bryce's private ChatGPT/Codex account package.
 * The build copies the base, then the overlay, into a plain directory of real files
 * (an Agent Plugin rejects a skill symlinked outside its root), and derives
 * .codex-plugin/plugin.json and .mcp.json from the root manifests so the two
 * manifest formats cannot drift. The overlay may replace only REPLACEABLE base
 * paths; any other collision is an error, so a shared reference or helper can
 * never fork silently.
 *
 *   node tools/agent/build-f1-dev-tools.mjs                 # build to artifacts/plugins/f1-dev-tools-codex
 *   node tools/agent/build-f1-dev-tools.mjs --out <dir>     # build elsewhere (the directory is replaced)
 *   node tools/agent/build-f1-dev-tools.mjs --check         # build to a temp dir under artifacts/, print issues, exit 1 on any
 *   node tools/agent/build-f1-dev-tools.mjs --pull [dir] [--dry-run]   # take edits made in an installed copy back
 *
 * PULL. Codex can edit an installed plugin in place and bumps its version on each edit, so the install lands in a
 * new ~/.codex/plugins/cache/<marketplace>/f1-dev-tools/<version>/ directory. With no dir, --pull reads the newest
 * version there (a dir that holds only version folders also resolves to its newest). Every build writes STAMP, the
 * sha256 and source path of each file it shipped, so --pull is a three-way merge against that build: a file changed
 * only in the install is written to its source (base or overlay; a base write is flagged shared, because the Claude
 * and Cursor package read it too), a file the install added goes to the overlay, a file it deleted is deleted at its
 * source, and a file changed on both sides is a conflict left for a person. The manifests map back into the
 * overlay's plugin.json (version, description, interface, apps; never an author email); .mcp.json maps back to
 * mcp.json. An install with no stamp (an older zip build) is refused: it cannot tell an edit from a stale copy.
 * Then commit the result like any edit; the account release is still Bryce's upload.
 *
 * HOOK. `--hook` is Codex's PostToolUse hook (.codex/hooks/plugin-pull.sh, apply_patch and Bash): it reads the hook
 * payload on stdin and, when the call touched Codex's f1-dev-tools plugin cache or reinstalled a plugin, pulls at
 * once and tells the model what it wrote (additionalContext) so the session commits it. It never blocks: silent
 * when nothing changed, exit 0 always.
 *
 * Exit 0: built, checked or pulled with no issue. Exit 1: an issue or conflict (listed). Exit 2: usage.
 * Publishing the account release stays Bryce's: upload the built directory. */
import { isDeepStrictEqual } from "node:util";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { exitIfHelp } from "../lib/cli-args.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const BASE = "plugins/f1-dev-tools";
export const OVERLAY = `${BASE}/variants/codex`;
export const DEFAULT_OUT = "artifacts/plugins/f1-dev-tools-codex";
/** Base paths the overlay may replace; every other collision is an issue. */
export const REPLACEABLE = new Set(["plugin.json", "README.md", "skills/f1-dev-tools/SKILL.md"]);
/** Skills that must stay manual only in this package (agents/openai.yaml). */
export const MANUAL_ONLY = ["f1-orchestrator", "f1-pr-steward"];
/** Manifest folders that would namespace skills when found above them (Codex 0.175). */
const FOREIGN_MANIFESTS = [".claude-plugin", ".cursor-plugin"];
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/;
/** The build record --pull merges against; written at the package root. */
export const STAMP = ".f1-build.json";
/** Files the build derives; --pull maps them back instead of copying them. */
const DERIVED = new Set([STAMP, "plugin.json", ".codex-plugin/plugin.json", ".mcp.json", "mcp.json"]);
const JUNK = (r) => r.split("/").some((seg) => seg === ".DS_Store" || seg === "node_modules" || seg === ".git");
const sha = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

function listFiles(dir, skip = () => false, rel = "") {
  const out = [];
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (skip(r)) continue;
    if (e.isSymbolicLink()) throw new Error(`${dir}/${r}: a symlink cannot ship in an Agent Plugin`);
    if (e.isDirectory()) out.push(...listFiles(dir, skip, r));
    else out.push(r);
  }
  return out.sort();
}

/** Plan the package: [{rel, from}] with overlay entries winning on REPLACEABLE paths. */
export function plan(root = ROOT) {
  const issues = [];
  const base = listFiles(path.join(root, BASE), (r) => r === "variants");
  const overlay = listFiles(path.join(root, OVERLAY));
  const files = new Map(base.map((r) => [r, `${BASE}/${r}`]));
  for (const r of overlay) {
    if (files.has(r) && !REPLACEABLE.has(r)) issues.push(`overlay ${r} collides with a shared base file; edit the base instead`);
    files.set(r, `${OVERLAY}/${r}`);
  }
  for (const r of REPLACEABLE) if (!overlay.includes(r)) issues.push(`overlay is missing ${r}`);
  return { files: [...files].map(([rel, from]) => ({ rel, from })), issues };
}

/** Write the .codex-plugin manifest Codex reads beside an Agent Plugins root manifest. */
export function codexManifest(root) {
  const ext = (root.extensions && root.extensions["com.openai"]) || {};
  const m = { name: root.name, version: root.version, description: root.description, author: root.author };
  if (ext.apps) m.apps = ext.apps;
  if (ext.interface) {
    m.interface = { ...ext.interface };
    const prompt = m.interface.defaultPrompt;
    if (typeof prompt === "string") m.interface.defaultPrompt = [prompt];
  }
  m.skills = "./skills";
  return m;
}

function linkIssues(out) {
  const issues = [];
  for (const rel of listFiles(out).filter((r) => r.endsWith(".md"))) {
    const text = fs.readFileSync(path.join(out, rel), "utf8");
    for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      const href = m[1];
      if (/^[a-z]+:/i.test(href) || href.startsWith("#")) continue;
      const target = path.resolve(path.dirname(path.join(out, rel)), href.split("#")[0]);
      if (!target.startsWith(out + path.sep) && target !== out) issues.push(`${rel}: link ${href} leaves the package`);
      else if (!fs.existsSync(target)) issues.push(`${rel}: link ${href} does not resolve`);
    }
  }
  return issues;
}

/** Check a built package directory; returns a list of issues (empty = good). */
export function check(out) {
  const issues = linkIssues(out);
  const read = (r) => fs.readFileSync(path.join(out, r), "utf8");
  const rootManifest = JSON.parse(read("plugin.json"));
  const derived = JSON.parse(read(".codex-plugin/plugin.json"));
  if (JSON.stringify(derived) !== JSON.stringify(codexManifest(rootManifest))) issues.push(".codex-plugin/plugin.json drifted from plugin.json");
  for (const r of ["plugin.json", ".codex-plugin/plugin.json", ".app.json", "mcp.json", ".mcp.json"]) {
    if (fs.existsSync(path.join(out, r)) && EMAIL.test(read(r))) issues.push(`${r} carries an email address`);
  }
  for (const d of FOREIGN_MANIFESTS) if (fs.existsSync(path.join(out, d))) issues.push(`${d}/ would namespace the package's skills differently per host`);
  for (const skill of fs.readdirSync(path.join(out, "skills"))) {
    const md = `skills/${skill}/SKILL.md`;
    if (!fs.existsSync(path.join(out, md))) { issues.push(`${md} is missing`); continue; }
    const name = (read(md).match(/^name:\s*"?([^"\n]+)"?\s*$/m) || [])[1];
    if (name !== skill) issues.push(`${md}: name ${name} differs from its folder`);
  }
  for (const skill of MANUAL_ONLY) {
    const y = `skills/${skill}/agents/openai.yaml`;
    if (!fs.existsSync(path.join(out, y)) || !/^\s+allow_implicit_invocation:\s*false\s*$/m.test(read(y))) {
      issues.push(`${y} must set policy.allow_implicit_invocation: false`);
    }
  }
  return issues;
}

const within = (dir, base) => { const r = path.relative(base, dir); return Boolean(r) && !r.startsWith("..") && !path.isAbsolute(r); };
/** Throw unless `out` is safe to delete: strictly inside the repository or the OS temp dir, never a source root or its ancestor. */
export function assertSafeOut(out, root = ROOT) {
  const o = path.resolve(out);
  for (const r of new Set([ROOT, path.resolve(root)])) {
    if (o === r || within(r, o)) throw new Error(`--out ${o} is the repository or an ancestor of it; refusing to delete it`);
  }
  if (!within(o, ROOT) && !within(o, path.resolve(os.tmpdir()))) {
    throw new Error(`--out ${o} is outside the repository and the OS temp dir; refusing to delete it`);
  }
  return o;
}

/** Build into `out` (replaced). Returns {out, files, issues}. */
export function build({ root = ROOT, out = path.join(ROOT, DEFAULT_OUT) } = {}) {
  assertSafeOut(out, root);
  const p = plan(root);
  fs.rmSync(out, { recursive: true, force: true });
  for (const { rel, from } of p.files) {
    fs.mkdirSync(path.dirname(path.join(out, rel)), { recursive: true });
    fs.copyFileSync(path.join(root, from), path.join(out, rel));
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(out, "plugin.json"), "utf8"));
  fs.mkdirSync(path.join(out, ".codex-plugin"), { recursive: true });
  fs.writeFileSync(path.join(out, ".codex-plugin/plugin.json"), JSON.stringify(codexManifest(manifest), null, 2) + "\n");
  if (fs.existsSync(path.join(out, "mcp.json"))) {
    const { $schema, ...mcp } = JSON.parse(fs.readFileSync(path.join(out, "mcp.json"), "utf8"));
    fs.writeFileSync(path.join(out, ".mcp.json"), JSON.stringify(mcp, null, 2) + "\n");
  }
  const files = Object.fromEntries(p.files.map(({ rel, from }) => [rel, { from, sha256: sha(path.join(out, rel)) }]));
  const stamp = { name: manifest.name, version: manifest.version, manifest: codexManifest(manifest), files };
  fs.writeFileSync(path.join(out, STAMP), JSON.stringify(stamp, null, 2) + "\n");
  return { out, files: p.files, issues: [...p.issues, ...check(out)] };
}

const semver = (v) => String(v || "").split(/[.+-]/).slice(0, 3).map((n) => Number.parseInt(n, 10) || 0);
/** Compare two versions as major.minor.patch: <0, 0 or >0. */
export function compareVersions(a, b) {
  const x = semver(a), y = semver(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/** The installed copy to pull: a package dir, a dir of version folders (newest wins), or Codex's plugin cache. */
export function resolveInstall(dir, { codexHome = process.env.CODEX_HOME || path.join(os.homedir(), ".codex") } = {}) {
  const newest = (parent) => {
    if (!fs.existsSync(parent)) return [];
    return fs.readdirSync(parent, { withFileTypes: true })
      .filter((e) => e.isDirectory() && /^\d+\.\d+\.\d+/.test(e.name)).map((e) => path.join(parent, e.name));
  };
  let candidates;
  if (dir) {
    const abs = path.resolve(dir);
    if (fs.existsSync(path.join(abs, "plugin.json")) || fs.existsSync(path.join(abs, ".codex-plugin/plugin.json"))) return abs;
    candidates = newest(abs);
  } else {
    const cache = path.join(codexHome, "plugins/cache");
    candidates = (fs.existsSync(cache) ? fs.readdirSync(cache) : []).flatMap((m) => newest(path.join(cache, m, "f1-dev-tools")));
  }
  candidates.sort((a, b) => compareVersions(path.basename(b), path.basename(a)) || fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return candidates[0] || null;
}

/**
 * Take the edits made in an installed copy back into the repository (three-way, against the copy's STAMP).
 * Returns {from, version, writes:[{rel, to, kind}], conflicts:[], issues:[]}; dryRun writes nothing.
 */
export function pull({ root = ROOT, from, dryRun = false } = {}) {
  const r = { from, version: null, writes: [], conflicts: [], issues: [] };
  if (!from || !fs.existsSync(from)) { r.issues.push(`no installed copy found${from ? ` at ${from}` : ""}`); return r; }
  const stampFile = path.join(from, STAMP);
  if (!fs.existsSync(stampFile)) {
    r.issues.push(`${from} has no ${STAMP}: it was not built from this repository (an older zip build?), so an edit cannot be told from a stale copy. Install a fresh build, then edit.`);
    return r;
  }
  const stamp = JSON.parse(fs.readFileSync(stampFile, "utf8"));
  const installed = listFiles(from, JUNK);
  const write = (to, data, rel, kind) => {
    if (typeof data === "string" && EMAIL.test(data) && kind !== "delete") { r.issues.push(`${rel}: carries an email address; not taken`); return; }
    r.writes.push({ rel, to, kind });
    if (dryRun) return;
    if (kind === "delete") { fs.rmSync(path.join(root, to), { force: true }); return; }
    fs.mkdirSync(path.dirname(path.join(root, to)), { recursive: true });
    fs.writeFileSync(path.join(root, to), data);
  };
  const repoSha = (to) => (fs.existsSync(path.join(root, to)) ? sha(path.join(root, to)) : null);
  // A stamp row's `from` is read from the installed copy, so it is untrusted: only a relative path inside the base
  // tree (which holds the overlay) may be read, written or deleted (#11503).
  const baseDir = path.resolve(root, BASE);
  const inTree = (rel, rec) => {
    const to = rec && rec.from;
    const abs = typeof to === "string" && !path.isAbsolute(to) ? path.resolve(root, to) : null;
    if (abs && abs.startsWith(baseDir + path.sep)) return true;
    r.issues.push(`${rel}: stamp source ${JSON.stringify(to)} is outside ${BASE}; not taken`);
    return false;
  };
  for (const rel of installed) {
    if (DERIVED.has(rel)) continue;
    const rec = stamp.files[rel];
    if (!rec) {
      const to = `${OVERLAY}/${rel}`;
      if (fs.existsSync(path.join(root, BASE, rel))) r.conflicts.push(`${rel}: added in the install, but the base now has it`);
      else if (fs.existsSync(path.join(root, to)) && repoSha(to) !== sha(path.join(from, rel))) r.conflicts.push(`${rel}: added in the install and in the overlay`);
      else if (!fs.existsSync(path.join(root, to))) write(to, fs.readFileSync(path.join(from, rel), "utf8"), rel, "new");
      continue;
    }
    const now = sha(path.join(from, rel));
    if (now === rec.sha256 || !inTree(rel, rec)) continue;
    const at = repoSha(rec.from);
    if (at === now) continue;
    if (at !== rec.sha256) { r.conflicts.push(`${rel}: changed in the install and in ${rec.from} since the build`); continue; }
    write(rec.from, fs.readFileSync(path.join(from, rel), "utf8"), rel, rec.from.startsWith(`${OVERLAY}/`) ? "edit" : "shared");
  }
  for (const [rel, rec] of Object.entries(stamp.files)) {
    if (DERIVED.has(rel) || installed.includes(rel) || !inTree(rel, rec)) continue;
    const at = repoSha(rec.from);
    if (at === null) continue;
    if (at !== rec.sha256) r.conflicts.push(`${rel}: deleted in the install, changed in ${rec.from} since the build`);
    else write(rec.from, null, rel, "delete");
  }
  // Manifests: the fields Codex edits map back into the overlay's plugin.json.
  const readJson = (rel) => (fs.existsSync(path.join(from, rel)) ? JSON.parse(fs.readFileSync(path.join(from, rel), "utf8")) : null);
  const codex = readJson(".codex-plugin/plugin.json") || {}, agent = readJson("plugin.json") || {};
  const agentExt = (agent.extensions && agent.extensions["com.openai"]) || {};
  // Compare the portable representation, including stamps from before the
  // Codex manifest used a prompt array. Never silently discard extra prompts.
  const portable = value => {
    const prompts = value?.defaultPrompt;
    if (!Array.isArray(prompts)) return value;
    if (prompts.length !== 1 || typeof prompts[0] !== "string") {
      r.conflicts.push("plugin.json interface: expected one portable default prompt");
      return undefined;
    }
    return { ...value, defaultPrompt: prompts[0] };
  };
  const was = { ...stamp.manifest, interface: portable(stamp.manifest.interface) };
  const same = isDeepStrictEqual;
  const pick = (key, agentVal) => {
    const installed = key === "interface" ? portable(codex.interface) : codex[key];
    const changes = [installed, agentVal].filter(v => v !== undefined && !same(v, was[key]));
    if (changes.length === 2 && !same(changes[0], changes[1])) {
      r.conflicts.push(`plugin.json ${key}: installed manifests disagree`);
      return undefined;
    }
    return changes[0];
  };
  const overlayRel = `${OVERLAY}/plugin.json`;
  const mine = JSON.parse(fs.readFileSync(path.join(root, overlayRel), "utf8"));
  const next = structuredClone(mine);
  const versions = [codex.version, agent.version].filter(Boolean).sort((a, b) => compareVersions(b, a));
  const taken = versions[0] && compareVersions(versions[0], was.version) > 0 ? versions[0] : null;
  r.version = { built: was.version, installed: versions[0] || null, repo: mine.version };
  if (taken) {
    if (compareVersions(taken, mine.version) > 0) next.version = taken;
    else if (compareVersions(taken, mine.version) < 0) r.issues.push(`version: the install says ${taken}, the repository already says ${mine.version}; kept ${mine.version}`);
  }
  for (const [key, agentVal, set] of [
    ["description", agent.description, (v) => { next.description = v; }],
    ["interface", portable(agentExt.interface), (v) => { ((next.extensions ??= {})["com.openai"] ??= {}).interface = v; }],
    ["apps", agentExt.apps, (v) => { ((next.extensions ??= {})["com.openai"] ??= {}).apps = v; }],
  ]) {
    const v = pick(key, agentVal);
    if (v === undefined) continue;
    const cur = key === "description" ? mine.description : ((mine.extensions || {})["com.openai"] || {})[key];
    if (!same(cur, was[key]) && !same(cur, v)) r.conflicts.push(`plugin.json ${key}: changed in the install and in the overlay since the build`);
    else set(v);
  }
  if (!same(next, mine)) write(overlayRel, JSON.stringify(next, null, 2) + "\n", "plugin.json", "edit");
  const mcp = readJson(".mcp.json"), mcpRel = `${OVERLAY}/mcp.json`;
  if (mcp && fs.existsSync(path.join(root, mcpRel))) {
    const { $schema, ...cur } = JSON.parse(fs.readFileSync(path.join(root, mcpRel), "utf8"));
    if (!same(cur, mcp)) write(mcpRel, JSON.stringify({ ...($schema ? { $schema } : {}), ...mcp }, null, 2) + "\n", ".mcp.json", "edit");
  }
  if (!dryRun && r.writes.length) {
    const tmp = path.join(root, "artifacts/tmp", `f1-dev-tools-pull-${process.pid}`);
    try { r.issues.push(...build({ root, out: tmp }).issues); } catch (e) { r.issues.push(String(e.message || e)); }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return r;
}

/** A tool call that may have changed Codex's installed copy: an edit in its plugin cache, or a reinstall. */
const HOOK_TRIGGER = /plugins\/cache\/[^\s"']*f1-dev-tools|codex\s+plugin\s+(?:add|marketplace\s+upgrade)\b/;

/** Codex PostToolUse: pull when the call touched the installed copy. Returns the hook's stdout object, or null. */
export function hook(payload, { root = ROOT, codexHome } = {}) {
  const input = JSON.stringify(payload && payload.tool_input !== undefined ? payload.tool_input : "");
  if (!HOOK_TRIGGER.test(input.replace(/\\\//g, "/"))) return null;
  let text;
  try {
    const from = resolveInstall(null, codexHome ? { codexHome } : undefined);
    if (!from) return null;
    const r = pull({ root, from });
    if (!r.writes.length && !r.conflicts.length && !r.issues.length) return null;
    const lines = [`F1 Dev Tools --pull from ${from} (Codex's installed copy):`];
    for (const w of r.writes) lines.push(`- ${w.kind} ${w.to}${w.kind === "shared" ? " (shared base: the Claude/Cursor package reads it too)" : ""}`);
    for (const c of r.conflicts) lines.push(`- CONFLICT ${c} (left alone: merge it by hand)`);
    for (const i of r.issues) lines.push(`- ISSUE ${i}`);
    if (r.writes.length) lines.push("Commit these repository changes through the AGENTS.md loop (floor, commit, push, PR).");
    text = lines.join("\n");
  } catch (e) {
    text = `F1 Dev Tools --pull failed: ${e.message || e}. Run node tools/agent/build-f1-dev-tools.mjs --pull --dry-run.`;
  }
  return { hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: text } };
}

/** Compare a fresh build with an extracted account release. Never pull changes into the repository. */
export function releaseDrift(expected, installed) {
  const remaining = new Set(listFiles(installed));
  const issues = [];
  for (const rel of listFiles(expected)) {
    if (!remaining.delete(rel)) {
      issues.push(`missing ${rel}`);
      continue;
    }
    const a = path.join(expected, rel), b = path.join(installed, rel);
    if (sha(a) === sha(b)) continue;
    if (rel === ".codex-plugin/plugin.json") {
      const manifest = JSON.parse(fs.readFileSync(a, "utf8"));
      const saved = JSON.parse(fs.readFileSync(b, "utf8"));
      // Plugin Creator may add an empty keywords array to the derived manifest.
      if (!("keywords" in manifest) && isDeepStrictEqual(saved.keywords, [])) delete saved.keywords;
      // The account service derives this field from the portable string.
      // Compare the full array so changes to text or prompt count still fail.
      if (typeof saved.interface?.defaultPrompt === "string" && Array.isArray(manifest.interface?.defaultPrompt)) {
        saved.interface.defaultPrompt = [saved.interface.defaultPrompt];
      }
      if (isDeepStrictEqual(saved, manifest)) continue;
    }
    issues.push(`changed ${rel}`);
  }
  return issues.concat([...remaining].map(rel => `unexpected ${rel}`));
}

export const USAGE = "usage: node tools/agent/build-f1-dev-tools.mjs [--out <dir>] [--check] | --verify-release <dir> | --pull [dir] [--dry-run] | --hook";

function main(argv) {
  if (argv[0] === "--verify-release") {
    if (argv.length !== 2 || argv[1].startsWith("--")) { console.error(USAGE); return 2; }
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "f1-release-"));
    try {
      const pkg = build({ out: path.join(tmp, "package") });
      const issues = [...pkg.issues, ...releaseDrift(pkg.out, path.resolve(argv[1]))];
      for (const issue of issues) console.error(issue);
      if (!issues.length) console.log("OK F1 Dev Tools release matches the checkout");
      return issues.length ? 1 : 0;
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  let out = path.join(ROOT, DEFAULT_OUT), checkOnly = false, pullFrom = null, pulling = false, dryRun = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--check") checkOnly = true;
    else if (argv[i] === "--out" && argv[i + 1]) out = path.resolve(argv[++i]);
    else if (argv[i] === "--pull") { pulling = true; if (argv[i + 1] && !argv[i + 1].startsWith("--")) pullFrom = argv[++i]; }
    else if (argv[i] === "--dry-run") dryRun = true;
    else if (argv[i] === "--hook") {
      let payload = null;
      try { payload = JSON.parse(fs.readFileSync(0, "utf8") || "null"); } catch { return 0; }
      const outObj = hook(payload);
      if (outObj) process.stdout.write(JSON.stringify(outObj) + "\n");
      return 0;
    }
    else { console.error(USAGE); return 2; }
  }
  if (pulling) {
    const from = resolveInstall(pullFrom);
    const r = pull({ from, dryRun });
    if (r.version) console.log(`version: built ${r.version.built}, installed ${r.version.installed}, repository ${r.version.repo}`);
    for (const w of r.writes) console.log(`${dryRun ? "WOULD " : ""}${w.kind.toUpperCase()} ${w.to}${w.kind === "shared" ? " (shared base: the Claude/Cursor package reads it too)" : ""}`);
    for (const c of r.conflicts) console.log(`CONFLICT ${c}`);
    for (const i of r.issues) console.log(`ISSUE ${i}`);
    const bad = r.conflicts.length + r.issues.length;
    console.log(`${bad ? "FAIL" : "OK"} pull from ${from || "(none)"}: ${r.writes.length} ${dryRun ? "pending" : "written"}, ${r.conflicts.length} conflict(s)`);
    return bad ? 1 : 0;
  }
  if (checkOnly) out = path.join(ROOT, "artifacts/tmp", `f1-dev-tools-check-${process.pid}`);
  const r = build({ out });
  if (checkOnly) fs.rmSync(out, { recursive: true, force: true });
  for (const i of r.issues) console.log(`ISSUE ${i}`);
  console.log(`${r.issues.length ? "FAIL" : "OK"} f1-dev-tools codex package: ${r.files.length + 3} files${checkOnly ? " (checked, not kept)" : ` -> ${path.relative(ROOT, out) || out}`}`);
  return r.issues.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  exitIfHelp(process.argv.slice(2), USAGE); // before any work: --help writes nothing
  process.exitCode = main(process.argv.slice(2));
}

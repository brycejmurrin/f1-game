#!/usr/bin/env node
// @doc Build the Codex F1 Dev Tools package from the shared base plus its overlay; --check verifies links, manifests, policy.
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
 *
 * Exit 0: built (or checked) with no issue. Exit 1: an issue (listed). Exit 2: usage.
 * Publishing the account release stays Bryce's: upload the built directory. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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
  if (ext.interface) m.interface = ext.interface;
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

/** Build into `out` (replaced). Returns {out, files, issues}. */
export function build({ root = ROOT, out = path.join(ROOT, DEFAULT_OUT) } = {}) {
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
  return { out, files: p.files, issues: [...p.issues, ...check(out)] };
}

function main(argv) {
  let out = path.join(ROOT, DEFAULT_OUT), checkOnly = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--check") checkOnly = true;
    else if (argv[i] === "--out" && argv[i + 1]) out = path.resolve(argv[++i]);
    else { console.error("usage: node tools/agent/build-f1-dev-tools.mjs [--out <dir>] [--check]"); return 2; }
  }
  if (checkOnly) out = path.join(ROOT, "artifacts/tmp", `f1-dev-tools-check-${process.pid}`);
  const r = build({ out });
  if (checkOnly) fs.rmSync(out, { recursive: true, force: true });
  for (const i of r.issues) console.log(`ISSUE ${i}`);
  console.log(`${r.issues.length ? "FAIL" : "OK"} f1-dev-tools codex package: ${r.files.length + 2} files${checkOnly ? " (checked, not kept)" : ` -> ${path.relative(ROOT, out) || out}`}`);
  return r.issues.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));

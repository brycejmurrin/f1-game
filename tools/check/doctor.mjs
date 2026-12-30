#!/usr/bin/env node
// @doc Read-only YAML/refs/mirrors/browser/deps doctor; --json and optional --catalog FILE. No browser or network.
// @skill check-changes
// YAML API: https://eemeli.org/yaml/#parsing-documents
import { exitIfHelp } from "../lib/cli-args.mjs";
exitIfHelp(process.argv[1]?.endsWith("/doctor.mjs") ? process.argv.slice(2) : [], "Usage: node tools/check/doctor.mjs [options]\nRead-only YAML/refs/mirrors/browser/deps doctor; --json and optional --catalog FILE. No browser or network.\n--browser-preflight inspects the configured cache for the pinned full Chromium build.\n--help prints this and exits 0.");
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parseDocument } from "yaml";
import { browserCacheResolution, browsersJsonRevision, CHROMIUM_LAYOUTS, executableFile, resolveChromium } from "../lib/chromium-path.mjs";
import { analyzeSessionCatalog, reconcilePluginState } from "../lib/session-contracts.mjs";
import { isMain } from "../lib/is-main.mjs";
import { splitFrontmatter } from "../lib/frontmatter.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const MAX_BYTES = 2 * 1024 * 1024;
const BROWSER_PREFLIGHT = "runtime.browser-preflight";
const safeName = (s) => typeof s === "string" && /^[\w.:/@ -]{1,200}$/.test(s) ? s : "(unnamed)";
function read(file) {
  if (fs.statSync(file).size > MAX_BYTES) throw new Error("file exceeds 2 MiB inspection limit");
  return fs.readFileSync(file, "utf8");
}
function filesBelow(dir, extension, limit = 2000) {
  const files = [];
  function visit(base) {
    for (const entry of fs.readdirSync(base, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(base, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile() && (!extension || extension.test(entry.name))) files.push(file);
      if (files.length > limit) throw new Error("inspection file limit exceeded");
    }
  }
  if (fs.existsSync(dir)) visit(dir);
  return files;
}
function inside(root, file) {
  const rel = path.relative(root, file);
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel));
}
function* markdownDestinations(text) {
  let fence;
  const prose = text.split(/\r?\n/).map((line) => {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined;
      return "";
    }
    if (!marker || (marker[1][0] === "`" && marker[2].includes("`"))) return line;
    fence = marker[1];
    return "";
  }).join("\n");

  // Scan in source order so backticks inside a link destination or title stay literal.
  const inlineCode = /(?<![\\`])(?:\\\\)*(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/;
  const link = /\]\(\s*(<[^>]+>|[^\s)]+)(?:\s+["'][^)]*)?\s*\)/;
  const codeOrLink = new RegExp(`${inlineCode.source}|${link.source}`, "g");
  for (const paragraph of prose.split(/\n[ \t]*\n/)) {
    for (const [, , destination] of paragraph.matchAll(codeOrLink)) {
      if (destination) yield destination.replace(/^<|>$/g, "");
    }
  }
}
function resourceState(resource, root) {
  if (!resource || typeof resource !== "object") return "unverified";
  if (resource.available === false || resource.resource_available === false || resource.exists === false
      || resource.resource_failed === true || resource.ok === false || resource.isError === true
      || ["missing", "failed", "unavailable"].includes(resource.status)) return "missing";
  const locator = resource.path ?? resource.uri;
  if (typeof locator !== "string" || !locator) return "unverified";
  let file;
  if (/^file:/i.test(locator)) {
    try { file = fileURLToPath(locator); } catch { return "unverified"; }
  } else if (/^[a-z][\w+.-]*:/i.test(locator)) return "remote";
  else file = path.resolve(root, locator);
  return fs.existsSync(file) ? "local-present" : "missing";
}

function inspectPinnedChromium(configuredCache) {
  const revision = browsersJsonRevision();
  let cacheDir;
  try {
    const resolved = fs.realpathSync(configuredCache);
    if (fs.statSync(resolved).isDirectory()) cacheDir = resolved;
  } catch { /* An absent or inaccessible cache cannot confirm a pinned build. */ }

  const pinnedExecutable = Boolean(cacheDir && revision && CHROMIUM_LAYOUTS.some((layout) => {
    const candidate = path.join(cacheDir, `chromium-${revision}`, layout);
    try {
      // A fallback symlink can occupy the expected location without the pinned bundle.
      return executableFile(candidate) && fs.realpathSync(candidate) === candidate;
    } catch { return false; }
  }));
  return { configuredExists: Boolean(cacheDir), revision, pinnedExecutable, liveGraphicsVerified: false };
}

/** Pure inspections only: no child process, network, npm install or browser. */
export function diagnose({ root = ROOT, catalog, env = process.env, nodeVersion = process.versions.node, browserPreflight = false } = {}) {
  root = path.resolve(root);
  const checks = [];
  const add = (id, status, message, details) => checks.push({ id, status, message, ...(details ? { details } : {}) });
  if (!fs.existsSync(path.join(root, "package.json"))) {
    add("runtime.node", "warn", "Node requirement is unverified without package.json");
    add("tree.root", "fail", "Root has no package.json");
  } else {
    try {
      const pkg = JSON.parse(read(path.join(root, "package.json")));
      const engine = pkg.engines?.node;
      const minimum = typeof engine === "string" && engine.match(/^>=\s*(\d+)(?:\.(\d+))?(?:\.(\d+))?\s*$/);
      const version = typeof nodeVersion === "string" && nodeVersion.match(/^(\d+)\.(\d+)\.(\d+)$/);
      if (engine == null || engine === "*") add("runtime.node", "pass", "Inspected package declares no Node version constraint");
      else if (!minimum || !version) add("runtime.node", "warn", "Node engine range or runtime version is unsupported by this inspector; compatibility remains unverified");
      else {
        const wanted = minimum.slice(1).map((v) => Number(v || 0));
        const actual = version.slice(1).map(Number);
        const difference = actual.map((v, i) => v - wanted[i]).find((v) => v !== 0) ?? 0;
        add("runtime.node", difference >= 0 ? "pass" : "fail", `Node ${nodeVersion}; package requires ${engine.trim()}`);
      }
      const require = createRequire(path.join(root, "package.json"));
      const missing = [];
      for (const name of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).sort()) {
        // The MCP SDK's published root entry may be absent; this project imports its server subpath.
        const entry = name === "@modelcontextprotocol/sdk" ? `${name}/server/index.js` : name;
        try { require.resolve(entry); } catch { missing.push(safeName(name)); }
      }
      add("runtime.dependencies", missing.length ? "fail" : "pass", missing.length ? "Declared dependencies are missing; run npm install" : "Declared dependencies resolve", { missing });
    } catch {
      if (!checks.some((c) => c.id === "runtime.node")) add("runtime.node", "warn", "Node requirement is unverified without a valid package.json");
      add("tree.package", "fail", "Cannot read a valid package.json");
    }
  }

  const skillsDir = path.join(root, ".claude/skills");
  const mirrorDir = path.join(root, ".agents/skills");
  const names = new Set();
  try {
    if (!fs.existsSync(skillsDir)) add("skills.root", "fail", "Missing .claude/skills directory");
    else for (const entry of fs.readdirSync(skillsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
      const name = entry.name;
      names.add(name);
      const dir = path.join(skillsDir, name);
      const file = path.join(dir, "SKILL.md");
      try {
        const text = read(file);
        const split = splitFrontmatter(text);
        if (!split.matched) throw new Error("Missing YAML frontmatter");
        const doc = parseDocument(split.fm, { uniqueKeys: true });
        if (doc.errors.length) {
          add(`skills.${name}.yaml`, "fail", "Invalid skill YAML frontmatter", { codes: doc.errors.map((e) => e.code) });
        } else {
          const fm = doc.toJS({ maxAliasCount: 20 });
          const valid = fm && !Array.isArray(fm) && fm.name === name && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(fm.name)
            && typeof fm.description === "string" && fm.description.trim().length > 0 && fm.description.length <= 1024;
          add(`skills.${name}.yaml`, valid ? "pass" : "fail", valid ? "Valid YAML name/description" : "Skill name/description fails schema or folder match");
        }
      } catch { add(`skills.${name}.yaml`, "fail", "Skill frontmatter is missing, unreadable or exceeds bounds"); }

      for (const resource of filesBelow(dir, /\.md$/)) {
        const broken = [];
        for (let target of markdownDestinations(read(resource))) {
          if (/^(?:[a-z][\w+.-]*:|#|\/\/)/i.test(target)) continue;
          try { target = decodeURIComponent(target.split(/[?#]/)[0]); } catch { broken.push("Malformed local destination"); continue; }
          if (!target) continue;
          const resolved = path.resolve(path.dirname(resource), target);
          if (!inside(root, resolved) || !fs.existsSync(resolved)) broken.push(safeName(target));
        }
        add(`skills.${name}.refs.${path.relative(dir, resource).replaceAll(path.sep, "/")}`, broken.length ? "fail" : "pass", broken.length ? "Missing or outside-root local references" : "Local Markdown references exist", { missing: broken });
      }
      try {
        const mirror = path.join(mirrorDir, name);
        const stat = fs.lstatSync(mirror);
        if (stat.isSymbolicLink()) {
          const valid = fs.readlinkSync(mirror) === `../../.claude/skills/${name}` && fs.realpathSync(mirror) === fs.realpathSync(dir);
          add(`skills.${name}.mirror`, valid ? "pass" : "fail", valid ? "Canonical mirror link resolves" : "Mirror link has a wrong target");
        } else if (stat.isDirectory()) {
          const sourceFiles = filesBelow(dir);
          const mirrorFiles = filesBelow(mirror);
          const valid = sourceFiles.length === mirrorFiles.length && sourceFiles.every((f) => {
            const other = path.join(mirror, path.relative(dir, f));
            return fs.existsSync(other) && read(f) === read(other);
          });
          add(`skills.${name}.mirror`, valid ? "pass" : "fail", valid ? "Copy mirror matches canonical resources" : "Copy mirror contents differ");
        } else add(`skills.${name}.mirror`, "fail", "Mirror is neither a symlink nor a directory");
      } catch { add(`skills.${name}.mirror`, "fail", "Missing or broken mirror link"); }
    }
    if (fs.existsSync(mirrorDir)) {
      const stale = fs.readdirSync(mirrorDir).filter((name) => !names.has(name));
      add("skills.mirror.stale", stale.length ? "fail" : "pass", stale.length ? "Mirror contains retired entries" : "No retired mirror entries", { entries: stale.map(safeName) });
    }
  } catch { add("skills.inspection", "fail", "Skill resource inspection failed or exceeded bounds"); }

  const browser = resolveChromium({ env });
  add("runtime.browser", browser && executableFile(browser.path) ? "pass" : "warn", browser && executableFile(browser.path) ? "Chromium executable exists; live boot remains unverified" : "No usable Chromium found; run tools/env/install-browsers.sh", { source: browser?.source ? safeName(browser.source) : "absent", liveVerified: false });
  const cache = browserCacheResolution({ env });
  add("runtime.browser-cache", cache.configuredWritable ? "pass" : "warn",
    cache.configuredWritable ? "Configured browser cache is writable" : cache.selected
      ? "Configured browser cache is not writable; bootstrap will use the selected fallback"
      : "No writable browser cache; set PLAYWRIGHT_BROWSERS_PATH", cache);
  if (browserPreflight) {
    const details = inspectPinnedChromium(cache.configured);
    const cacheState = details.configuredExists ? "present" : "missing or inaccessible";
    const executableState = details.pinnedExecutable ? "executable" : "unconfirmed";
    add(BROWSER_PREFLIGHT, details.pinnedExecutable ? "pass" : "warn",
      `Configured cache ${cacheState}. Full Chromium revision ${details.revision ?? "unknown"}: ${executableState}. WebGL2 and live graphics unverified.`, details);
  }
  for (const command of ["python3", "tmux"]) {
    const present = (env.PATH || "").split(path.delimiter).filter(Boolean).some((dir) => executableFile(path.join(dir, command)));
    add(`runtime.${command}`, present ? "pass" : "warn", present ? `${command} is available` : `${command} is missing${command === "tmux" ? "; persistent chrome-start/chrome-stop unavailable; attached chrome_* or per-call CLI still work" : "; required by hooks and Python tools"}`);
  }
  try {
    const tools = filesBelow(path.join(root, "tools"), /\.(?:mjs|cjs|js|py|sh)$/).map((file) => {
      const header = read(file).split("\n").slice(0, 50).join("\n");
      return { path: path.relative(root, file).replaceAll(path.sep, "/"), documented: /@doc\s+\S/.test(header), skill: header.match(/@skill\s+([\w-]+)/)?.[1] || null };
    });
    add("tools.local-catalog", "pass", "Local tool inventory inspected without execution", { count: tools.length, tools });
  } catch { add("tools.local-catalog", "fail", "Tool inventory failed or exceeded bounds"); }

  if (catalog !== undefined) {
    try {
      const input = typeof catalog === "string" ? JSON.parse(read(path.resolve(catalog))) : catalog;
      const analysis = analyzeSessionCatalog(input);
      add("session.catalog", analysis.ok ? "pass" : "fail", "Supplied host catalog inspected; availability is not execution proof", analysis);
      for (const warning of analysis.warnings) add(`session.${warning.code}`, "warn", warning.fix, { count: warning.count });
      for (const [i, skill] of (input.skills || []).entries()) {
        if (!skill || typeof skill !== "object") continue;
        const resources = skill.resources || [];
        const states = [resourceState(skill, root), ...resources.map((r) => resourceState(r, root))];
        const missing = states.includes("missing"), remote = states.includes("remote");
        const unverified = remote || states.includes("unverified");
        add(`session.skill.${i}.resources`, missing || unverified ? "warn" : "pass", missing
          ? "Local resources are missing or supplied metadata reports unavailable resources"
          : remote ? "Remote skill resource locators remain unverified; no filesystem lookup or remote request was made"
          : unverified ? "Skill resource location was not supplied; availability remains unverified"
          : "Supplied local skill resources exist; execution remains unverified", {
          name: safeName(skill.name), verified: false, state: missing ? "missing" : unverified ? "unverified" : "local-present",
          remoteResources: states.filter((s) => s === "remote").length,
        });
      }
      for (const [i, connector] of (input.connectors || []).entries()) {
        const state = reconcilePluginState(connector.dependenciesResult ?? { source_plugin_id: connector.id, source_plugin_installed: connector.installed, source_plugin_user_enabled: connector.enabled }, connector.permissionsResults || []);
        add(`session.connector.${i}`, state.ready ? "pass" : "warn", state.ready ? "Connector metadata reports installed and enabled; live service unverified" : "Connector readiness is absent or contradictory", { state: state.state, enabled: state.enabled, ready: state.ready });
      }
    } catch { add("session.catalog", "fail", "Catalog must be readable bounded JSON: a tool array or {tools,skills,connectors}"); }
  } else add("session.catalog", "warn", "Host tool catalog was not supplied; use --catalog (MCP: apex_doctor {hostToolNames}) to inspect hosted capabilities");
  const summary = { pass: 0, warn: 0, fail: 0 };
  for (const check of checks) summary[check.status]++;
  return { ok: summary.fail === 0, mode: "tree", checks, summary };
}

export function doctorMain(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs({ args: argv, allowPositionals: false, options: {
      "browser-preflight": { type: "boolean" },
      json: { type: "boolean" }, tree: { type: "boolean" }, root: { type: "string" }, catalog: { type: "string" }, help: { type: "boolean", short: "h" },
    } }).values;
  } catch (e) { console.error(e.message); return 2; }
  if (args.help) {
    console.log("Usage: node tools/check/doctor.mjs [--tree] [--json] [--root DIR] [--catalog FILE] [--browser-preflight]\nRead-only: no browser, network, child processes, writes or installs.\nCatalog: tool array, or {tools:[{name,description}],skills:[{name,path,available,body,requiresFilesystem,skill_root,resources:[{path,uri,exists,ok}]}],connectors:[{id,installed,enabled,dependenciesResult,permissionsResults}]}.\nNode inspection supports >=minimum engines; other ranges remain unverified.\nSecrets and credential values are never included in results.\nExit 0: no failures (warnings may remain); 1: failed checks; 2: invalid CLI.");
    return 0;
  }
  const result = diagnose({ root: args.root || ROOT, catalog: args.catalog, browserPreflight: args["browser-preflight"] });
  if (args.json) console.log(JSON.stringify(result, null, 2));
  else {
    for (const check of result.checks) if (check.status !== "pass" || check.id === BROWSER_PREFLIGHT) console.log(`${check.status.toUpperCase()} ${check.id}: ${check.message}`);
    console.log(`doctor: ${result.summary.pass} pass, ${result.summary.warn} warning, ${result.summary.fail} fail (tree only; live services unverified)`);
  }
  return result.ok ? 0 : 1;
}
if (isMain(import.meta.url)) process.exitCode = doctorMain();

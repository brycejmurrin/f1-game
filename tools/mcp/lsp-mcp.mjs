#!/usr/bin/env node
// @doc Stdio MCP code intelligence over TypeScript 7's native `tsc --lsp`: definition, references, symbols, hover, diagnostics.
/* lsp-mcp — go-to-definition / find-references for agents, instead of grep.
 *
 * WHY THIS AND NOT A STOCK BRIDGE (measured 2026-10-18, docs/notes/LSP-MCP-2026-10-18.md):
 *   - Claude Code plugin LSP servers do not start in cloud sessions; project
 *     .mcp.json servers do. So code intelligence has to arrive as an MCP server.
 *   - isaacphi/mcp-language-server v0.1.1 cannot initialize TS 7's native LSP
 *     (it sends semanticTokens.requests.range: null, tsgo answers InvalidParams).
 *     Over typescript-language-server + TS 5 it connects, but returns a whole
 *     IIFE body per definition (GameHud: 178k chars) and cannot resolve the
 *     qualified names this codebase is made of (`Liveries.forTeam`).
 *   - `typescript` (^7, a devDependency already) ships `tsc --lsp --stdio`:
 *     nothing to install, ~55 ms to initialize.
 *
 * The code is script-global IIFEs (`const Tracks = (function(){…})()`), which
 * jsconfig.json makes one project, so a member is resolved where it is USED:
 * the first `Head.member` occurrence in js/ is the query position.
 * Positions in and out are ONE-based. Files changed on disk are re-sent before
 * every query, so answers follow the working tree.
 *
 *   node tools/mcp/lsp-mcp.mjs                      # stdio MCP (the .mcp.json entry)
 *   node tools/mcp/lsp-mcp.mjs def Liveries.forTeam # the same tools from a shell
 *   node tools/mcp/lsp-mcp.mjs refs Tracks.curvature | sym GameHud | hover X.y | diag js/game.js
 *   node tools/mcp/lsp-mcp.mjs --install-cloud-cwd-shim  # Cursor Cloud: /agent host cwd → tools/mcp/*
 */
import { execFile, execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import { buildIndex, checkFile, summarizeFile } from "./member-check.mjs";
import { EDGE_KINDS, EDGE_PAGE_LIMIT, EDGE_PAGE_SIZE, ScriptEdges } from "./lsp-script-edges.mjs";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { isMain } from "../lib/is-main.mjs";
import { handleStdioRpc, rpcError } from "./mcp-stdio-host.mjs";

// espree / eslint-scope load on first use, not at module load: `npm ci` in session-start.sh rewrites
// node_modules while the client starts this server, and `initialize` / `tools/list` need neither (#6867).
const lazyRequire = createRequire(import.meta.url);
const parse = (...a) => lazyRequire("espree").parse(...a);
const analyze = (...a) => lazyRequire("eslint-scope").analyze(...a);
const execFileAsync = promisify(execFile);

// -z accepts NUL-separated input on older Git versions too. The response
// headers are newline-terminated and each blob is framed by its byte length.
async function readGitBlobs(root, revision, files, timeout) {
  const maxBytes = 32 * 1024 * 1024;
  const child = spawn("git", ["cat-file", "--batch", "-z"], { cwd: root, stdio: ["pipe", "pipe", "ignore"] });
  const bytes = await new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0, failure;
    const fail = message => {
      failure ??= Error(message);
      child.kill("SIGKILL");
    };
    const timer = setTimeout(() => fail("Timed out prefetching Git diagnostic baselines"), timeout);
    child.stdout.on("data", chunk => {
      size += chunk.length;
      if (size > maxBytes) fail("Git diagnostic baselines exceed 32 MiB");
      else chunks.push(chunk);
    });
    child.stdin.on("error", () => fail("Could not write the Git diagnostic baseline request"));
    child.on("error", error => { failure ??= error; });
    child.once("close", code => {
      clearTimeout(timer);
      if (failure || code !== 0) reject(failure ?? Error(`Git diagnostic baseline prefetch exited with code ${code}`));
      else resolve(Buffer.concat(chunks, size));
    });
    child.stdin.end(files.map(file => `${revision}:${file}\0`).join(""));
  });
  const contents = new Map();
  let offset = 0;
  for (const file of files) {
    const newline = bytes.indexOf(10, offset);
    const header = newline < 0 ? "" : bytes.toString("ascii", offset, newline);
    const match = /^[0-9a-f]{40,64} blob (\d+)$/.exec(header);
    if (!match) throw Error(`Could not prefetch Git diagnostic baseline for ${file}`);
    const end = newline + 1 + Number(match[1]);
    if (bytes[end] !== 10) throw Error(`Incomplete Git diagnostic baseline for ${file}`);
    contents.set(file, bytes.toString("utf8", newline + 1, end));
    offset = end + 1;
  }
  if (offset !== bytes.length) throw Error("Unexpected extra Git diagnostic baseline output");
  return contents;
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// Cursor Cloud's exec-daemon cwd is `/agent` while the checkout lives at
// `/agent/repos/<name>`. `.cursor/mcp.json` launches `bash tools/mcp/…` with a
// relative path, so without a shim every stdio MCP exits 127 before initialize
// (measured 2026-11-18: apex-lsp host discovery failed; shell from /agent
// reproduced `No such file or directory`). The shim re-execs the real script
// by absolute path; output-level-mcp.sh then `cd`s to the repo for children.
export const CLOUD_CWD_SHIM_SCRIPTS = Object.freeze(["output-level-mcp.sh", "lsp-mcp.sh"]);

/** @returns {{ host: string, reposDir: string, repo: string } | null} */
export function cloudAgentLayout(repoRoot = ROOT) {
  const repo = path.resolve(repoRoot);
  const reposDir = path.dirname(repo);
  const host = path.dirname(reposDir);
  if (path.basename(reposDir) !== "repos") return null;
  return { host, reposDir, repo };
}

/** Ensure `dir` exists and is writable (Cursor Cloud `/agent` is root-owned). */
export function ensureWritableDir(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    return { dir, escalated: false };
  } catch (e) {
    // `/agent` on Cursor Cloud is root-owned; passwordless sudo is available in the VM.
    try {
      execFileSync("sudo", ["-n", "mkdir", "-p", dir], { stdio: ["ignore", "pipe", "pipe"] });
      execFileSync("sudo", ["-n", "chown", `${process.getuid()}:${process.getgid()}`, dir], { stdio: ["ignore", "pipe", "pipe"] });
      const parent = path.dirname(dir);
      try { fs.accessSync(parent, fs.constants.W_OK); }
      catch {
        try { execFileSync("sudo", ["-n", "chown", `${process.getuid()}:${process.getgid()}`, parent], { stdio: ["ignore", "pipe", "pipe"] }); }
        catch { /* parent may stay root-owned; shimDir writable is enough */ }
      }
      fs.accessSync(dir, fs.constants.W_OK);
      return { dir, escalated: true };
    } catch (e2) {
      throw Error(`cannot create writable ${dir}: ${e.message}; sudo: ${e2.message}`);
    }
  }
}

/** `s` as one single-quoted bash word: nothing inside expands (`$`, backticks, `\\`), unlike
 *  JSON.stringify's double quotes. #10823 */
export const shellQuote = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

/** Install relative-path proxies under `<host>/tools/mcp/` for Cursor Cloud. */
export function installCloudCwdShim({ repoRoot = ROOT, hostCwd, scripts = CLOUD_CWD_SHIM_SCRIPTS } = {}) {
  const layout = cloudAgentLayout(repoRoot);
  const host = hostCwd ? path.resolve(hostCwd) : layout?.host;
  const repo = layout?.repo ?? path.resolve(repoRoot);
  if (!host) throw Error("install-cloud-cwd-shim needs a Cursor Cloud /agent/repos/<repo> layout (or hostCwd)");
  const shimDir = path.join(host, "tools/mcp");
  const ensured = ensureWritableDir(shimDir);
  const written = [];
  for (const name of scripts) {
    const target = path.join(repo, "tools/mcp", name);
    if (!fs.existsSync(target)) throw Error(`missing ${path.relative(repo, target) || target}`);
    const shim = path.join(shimDir, name);
    // Absolute re-exec so the real script's ROOT=$(dirname $0)/../.. resolves inside the repo.
    const body = [
      "#!/usr/bin/env bash",
      `# Cursor Cloud host-cwd shim for apex-lsp (and any MCP that hops through ${name}).`,
      "set -euo pipefail",
      `exec bash ${shellQuote(target)} "$@"`,
      "",
    ].join("\n");
    fs.writeFileSync(shim, body, { mode: 0o755 });
    written.push(shim);
  }
  return { host, repo, shimDir, written, escalated: ensured.escalated };
}
const SRC = "js";
const ANCHOR = "js/core/log.js";   // tsgo searches open projects only: one open file loads jsconfig's
const KIND = { 5: "class", 6: "method", 7: "property", 8: "field", 9: "constructor", 12: "function", 13: "variable", 14: "constant" };
const MAX_ROWS = 200;
const CANDIDATES = 6;
const AMBIGUOUS = 4;   // more same-named top-level declarations than this: references refuse to pick one
const BODY_LINES = 40;   // definition body cap (maxLines raises it)
const FN_KINDS = new Set([5, 6, 9, 12]);   // class, method, constructor, function
// Classic and module scripts. Data blocks, import maps and speculation rules are not JavaScript source.
const INLINE_JS_TYPES = new Set([
  "", "module",
  "application/ecmascript", "application/javascript", "application/x-ecmascript", "application/x-javascript",
  "text/ecmascript", "text/javascript", "text/javascript1.0", "text/javascript1.1", "text/javascript1.2",
  "text/javascript1.3", "text/javascript1.4", "text/javascript1.5", "text/jscript", "text/livescript",
  "text/x-ecmascript", "text/x-javascript",
]);
// Diagnostics worth an agent's attention with checkJs off project-wide: unknown names,
// "did you mean" typos, wrong arity, assigning a const, calling a non-function, redeclaring.
// TS2339 (property missing) is left out: expando objects make it noise (2026-10-18 probe).
const DIAG_CODES = new Set([2304, 2551, 2552, 2554, 2555, 2588, 2349, 2451]);
// Modules receive the game façade as an untyped `G` parameter; its contract is
// `interface GameCtx` in types/game-ctx.d.ts (AGENTS.md §Layout), so G.x answers from there.
// `impl` is the object literal that implements it: lsp_definition adds that member's row after the contract row (#6760).
const FACADES = { G: { iface: "GameCtx", file: "types/game-ctx.d.ts", impl: { file: "js/game.js", literal: "G" } } };
// A circuit's scenery(api) callback destructures TrackGeom's emitters from its `api` argument (`const { addBox } = api`):
// in these dirs an `api` destructure is an alias of TrackGeom's member (#6492; the contract is test-frozen).
const SCENERY_API = { head: "TrackGeom", local: "api", dirs: ["circuits/scenery/", "track/scenery/"] };   // under src   // query positions tried per symbol before the text fallback

// An LSP answer worth returning: a non-empty location list, or a hover that says more than `any`.
const answered = r => Array.isArray(r) ? r.length > 0
  : !!r && !(r.contents && /^\s*(```\w*\s*)?(\(\w+\) )?[\w.$]*:?\s*any\s*(```)?\s*$/.test(typeof r.contents === "string" ? r.contents : r.contents.value || ""));

const sourceStamp = stat => `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}:${stat.ino}`;
const sourceLanguage = file => /\.(?:[cm]?js|[cm]?ts)$/.test(file);
// tsgo reports a string-literal member at the name, after the opening quote.
const quotedKeyOffset = node => node.type === "Literal" && typeof node.value === "string" ? 1 : 0;
const objectName = n => n?.type === "Identifier" ? n.name : n?.type === "MemberExpression" && !n.computed ? `${objectName(n.object)}.${objectName(n.property)}` : "";
const iife = n => n?.type === "CallExpression" && ["FunctionExpression", "ArrowFunctionExpression"].includes(n.callee?.type) ? n.callee : null;
const GLOBAL_OBJECT_NAMES = ["window", "self", "globalThis"];

function qualifiedPattern(names, allowHost = false) {
  const [head, ...parts] = names.map(name => name.replace(/[$]/g, "\\$"));
  const member = (name, capture = false) => {
    const key = capture ? `(${name})` : name;
    return `\\s*(?:\\??\\.\\s*${key}(?![\\w$])|(?:\\?\\.\\s*)?\\[\\s*(?:"${key}"|'${key}')\\s*\\])`;
  };
  const receiver = allowHost ? `(?:(?<host>${GLOBAL_OBJECT_NAMES.join("|")})${member(head)}|${head}(?![\\w$]))` : `${head}(?![\\w$])`;
  const chain = parts.map((name, index) => member(name, index === parts.length - 1)).join("");
  return new RegExp(`(?<![\\w$])${receiver}${chain}`, "gd");
}

function qualifiedMemberIndex(match) {
  const [dotted, doubleQuoted, singleQuoted] = match.indices.slice(-3);
  return (dotted || doubleQuoted || singleQuoted)[0];
}

function startsQualifiedReceiver(source, index) {
  let before = index - 1;
  while (before >= 0 && /\s/.test(source[before])) before--;
  return source[before] !== "." || source.slice(before - 2, before + 1) === "...";
}

// B9 (2026-11-20): a typo (`Career.inCarer`, `Carer`) ended at "not found" with no way forward. Near names by edit
// distance (1 edit under 6 characters, else 2), with the first letter's case kept.
function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1].toLowerCase() === b[j - 1].toLowerCase() ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
export function nearNames(name, pool, max = 3) {
  const limit = name.length >= 6 ? 2 : 1;
  const upper = ch => ch !== ch.toLowerCase();   // `Carer` means a global: `care` / `career` locals are noise
  return [...new Set(pool)].filter(c => c !== name && upper(c[0]) === upper(name[0])).map(c => [c, editDistance(name, c)]).filter(([, d]) => d <= limit)
    .sort((x, y) => x[1] - y[1] || x[0].localeCompare(y[0])).slice(0, max).map(([c]) => c);
}

function scopePath(value) {
  if (value === undefined) return null;
  if (path.isAbsolute(value) || /^[\\/]/.test(value) || /^[A-Za-z]:/.test(value)) throw Error("path must be repo-relative");
  if (/[*?\[\]{}]/.test(value)) throw Error("path does not accept globs");
  const parts = value.replace(/\\/g, "/").split("/");
  if (parts.includes("..")) throw Error("path cannot contain traversal (..)");
  const normalized = parts.filter(p => p && p !== ".").join("/");
  if (!normalized) throw Error("path must name a repo-relative file or directory");
  return normalized;
}

const inScope = (file, scope) => {
  const normalized = file.replace(/\\/g, "/");
  return !scope || normalized === scope || normalized.startsWith(`${scope}/`);
};

// What a row IS, from the identifier at `col`: the declaration, an IIFE export-list
// entry, an alias (`const { x } = Head`, `const x = Head.x`), or a use. Ranks
// definitions (def first) and tags every row so an agent can skip the noise.
const TAG_RANK = { def: 0, export: 1, alias: 2, use: 3 };
export function classify(line, col, next = "") {
  const before = line.slice(0, col), after = line.slice(col).replace(/^[\w$]+/, "");
  if (/\b(function\*?|class|interface|type|enum)\s+$/.test(before) || /\breadonly\s+$/.test(before)) return "def";
  // `window.Head = …` at a statement start is where a window global is declared (#6760): a def, not a use.
  if (/^\s*window\.$/.test(before) && /^\s*=(?![=>])/.test(after)) return "def";
  // `const { a } = Head` / `const K = Head;`: the head itself is being aliased.
  if (/^\s*([;,)]|$)/.test(after) && (/\}\s*=\s*(window\.)?$/.test(before) || /\b(const|let|var)\s+[\w$]+\s*=\s*(window\.)?$/.test(before))) return "alias";
  if (/\b(const|let|var)\s*[{[][^}\]]*$/.test(before)) return "alias";
  // `const x = …` and later declarators (`const a = 1, x = …`): a bare member expression is an alias.
  if (/\b(const|let|var)\s+$/.test(before) || (/^\s*(const|let|var)\s/.test(line) && /,\s*$/.test(before) && /^\s*=(?!=)/.test(after)))
    return /^\s*=\s*(window\.)?[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*\s*([;,].*|\/\/.*)?$/.test(after) ? "alias" : "def";   // `= 0.03` is a value (2026-11-20)
  const closesDestructure = !/\breturn\b/.test(before) && /^[^;]*?\}\s*=(?![=>])/.test(`${after}\n${next}`);
  if ((/^\s*(async\s+)?(get\s+|set\s+)?$/.test(before) || /[{,]\s*$/.test(before)) && (/^\??\s*:(?!:)/.test(after) || /^\s*\([^)]*\)\s*\{/.test(after)))
    return closesDestructure && /^\s*:\s*[\w$]+\s*[,}]/.test(after) ? "alias" : "def";
  // A shorthand list that closes with `} = expr` (maybe lines later) is a destructure, else an export list.
  if (isShorthand(line, col)) return closesDestructure ? "alias" : "export";
  // `const lerp = M4.lerp` / `const a = 1, lerp = M4.lerp;`: the member is read only to rename it.
  if (/^\s*(const|let|var)\s/.test(line) && /(?:\b(?:const|let|var)\s+|,\s*)[\w$]+\s*=\s*(?:window\.)?(?:[\w$]+\??\.)+$/.test(before) && /^\s*([;,]|\/\/|$)/.test(after)) return "alias";
  return "use";
}

// Is the identifier at `col` a shorthand property (`{ a, name, b }`) — an export, not a declaration?
// The innermost bracket still open before `col` on this line must be `{`: in `addEventListener("click", onX, true)`
// or `[a, b]` the name is an argument or element, a USE (2026-11-20: ~250 such sites dropped out of lsp_callers).
// No opener on the line (a multi-line `return {` list) keeps the shorthand reading.
const openerBefore = (s) => {
  const stack = [];
  for (let i = 0, q = null; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === "\\") i++; else if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'" || ch === "`") q = ch;
    else if ("({[".includes(ch)) stack.push(ch);
    else if (")}]".includes(ch)) stack.pop();
  }
  return stack.at(-1) || null;
};
const isShorthand = (line, col) => /^[\w$]+\s*[,}]/.test(line.slice(col)) && !/(const|let|var|function)\s+$/.test(line.slice(0, col))
  && !["(", "["].includes(openerBefore(line.slice(0, col)));

// Which characters of a source text are NOT code: comments, string and template text
// (a template's `${…}` is code again), regex literals. One pass, state carried across
// lines, so a block comment, a multi-line template and `x\n  * y` are all classified
// right (the per-line heuristic it replaces was fooled by each, review 2026-10-18).
const REGEX_AFTER = /(^|[(,=:[!&|?{};+\-*%<>~^]|\b(?:return|typeof|case|in|of|delete|void|throw|new|else|do|yield|await))\s*$/;
export function codeMask(text, { htmlComments = false } = {}) {
  const mask = new Uint8Array(text.length), stack = [];   // stack: "tpl" | brace depth (number) of a ${…}
  let i = 0;
  const skipTo = (end, k) => { for (; k < text.length && !end(k); k++) mask[k] = 1; return k; };
  const lineEnd = k => text[k] === "\n" || text[k] === "\r";
  while (i < text.length) {
    const c = text[i], top = stack[stack.length - 1];
    if (top === "tpl") {
      if (c === "\\") { mask[i] = mask[i + 1] = 1; i += 2; continue; }
      if (c === "`") { mask[i++] = 1; stack.pop(); continue; }
      if (c === "$" && text[i + 1] === "{") { mask[i] = mask[i + 1] = 1; i += 2; stack.push(0); continue; }
      mask[i++] = 1; continue;
    }
    if (c === "/" && text[i + 1] === "/") { i = skipTo(lineEnd, i); continue; }
    // Classic scripts allow HTML-like line comments. A closing marker must start a line.
    if (htmlComments && (text.startsWith("<!--", i) || (text.startsWith("-->", i) &&
      !text.slice(Math.max(text.lastIndexOf("\n", i - 1), text.lastIndexOf("\r", i - 1)) + 1, i).trim()))) {
      i = skipTo(lineEnd, i); continue;
    }
    if (c === "/" && text[i + 1] === "*") { const e = text.indexOf("*/", i + 2), end = e < 0 ? text.length : e + 2; mask.fill(1, i, end); i = end; continue; }
    if (c === "'" || c === '"') {
      let k = i + 1;
      for (; k < text.length && text[k] !== c && text[k] !== "\n"; k++) if (text[k] === "\\") k++;
      mask.fill(1, i, Math.min(k + 1, text.length)); i = k + 1; continue;
    }
    if (c === "`") { mask[i++] = 1; stack.push("tpl"); continue; }
    if (c === "/" && REGEX_AFTER.test(text.slice(Math.max(0, i - 12), i))) {
      let k = i + 1, cls = false;
      for (; k < text.length && text[k] !== "\n"; k++) {
        if (text[k] === "\\") { k++; continue; }
        if (text[k] === "[") cls = true; else if (text[k] === "]") cls = false; else if (text[k] === "/" && !cls) break;
      }
      if (text[k] === "/") { k++; while (/[a-z]/.test(text[k] || "")) k++; mask.fill(1, i, k); i = k; continue; }
    }
    if (typeof top === "number") {
      if (c === "{") stack[stack.length - 1]++;
      else if (c === "}") { if (top === 0) { mask[i++] = 1; stack.pop(); continue; } stack[stack.length - 1]--; }
    }
    i++;
  }
  return mask;
}
// Line-level form (one line's own context only); the server uses the file mask (Lsp.nonCode).
export function inCommentOrString(line, i) {
  if (/^\s*\*(\s|\/|$)/.test(line)) return true;   // a block comment's continuation line
  return !!codeMask(line)[i];
}

function visit(node, fn) {
  if (!node || typeof node.type !== "string") return;
  fn(node);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) for (const child of value) visit(child, fn);
    else if (value && typeof value === "object") visit(value, fn);
  }
}

function visitParents(node, fn, parents = []) {
  if (!node || typeof node.type !== "string") return;
  fn(node, parents);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) for (const child of value) visitParents(child, fn, [...parents, node]);
    else if (value && typeof value === "object") visitParents(value, fn, [...parents, node]);
  }
}

function walk(root, dir, out = []) {
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(root, p, out); else if (/\.(?:[cm]?js|ts)$/.test(e.name)) out.push(p);
  }
  return out;
}

// Project configuration changes are graph changes, not ordinary watched-file
// changes. TypeScript's LSP keeps the old project until it is restarted, so
// retain the exact config text (including local `extends` files) and restart
// before a query when that graph changes.
function jsonConfig(text, invalid = {}) {
  let out = "", string = false, quote = "", escaped = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i], n = text[i + 1];
    if (string) {
      out += c;
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === quote) string = false;
      continue;
    }
    if (c === '"' || c === "'") { string = true; quote = c; out += c; continue; }
    if (c === "/" && n === "/") { while (i < text.length && text[i] !== "\n") i++; out += "\n"; continue; }
    if (c === "/" && n === "*") { i += 2; while (i + 1 < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++; i++; continue; }
    if (c === ",") {
      let j = i + 1;
      while (/\s/.test(text[j] || "")) j++;
      if (text[j] === "}" || text[j] === "]") continue;
    }
    out += c;
  }
  try { return JSON.parse(out); } catch { return invalid; }
}

function resolveConfig(spec, from) {
  if (spec.startsWith(".") || path.isAbsolute(spec)) {
    let file = path.resolve(from, spec);
    if (!path.extname(file)) file += ".json";
    return file;
  }
  const require = createRequire(path.join(from, "__apex_lsp_config__.cjs"));
  for (const candidate of [spec, `${spec}.json`, `${spec}/tsconfig.json`]) {
    try {
      const file = require.resolve(candidate);
      if (file.endsWith(".json")) return file;
    } catch { /* try the next Node-resolvable package config shape */ }
  }
  return null;
}

function configFiles(root, src) {
  const found = new Set(), visit = file => {
    file = path.resolve(file);
    if (found.has(file)) return;
    found.add(file);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return;
    const ext = jsonConfig(fs.readFileSync(file, "utf8")).extends;
    for (const spec of Array.isArray(ext) ? ext : ext ? [ext] : []) {
      if (typeof spec !== "string") continue;
      const next = resolveConfig(spec, path.dirname(file));
      if (next) visit(next);
    }
  }, search = dir => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) search(p);
      else if (e.name === "jsconfig.json" || e.name === "tsconfig.json") visit(p);
    }
  };
  visit(path.join(root, "jsconfig.json")); visit(path.join(root, "tsconfig.json"));
  search(path.join(root, src));
  return found;
}

export class Lsp {
  // tsc --lsp holds ~400 MB beside SwiftShader runs: it starts on the first tool
  // call, never at session start, and exits after idleMs without one.
  constructor({ root = ROOT, src = SRC, anchor = ANCHOR, cmd = process.env.APEX_LSP_TSC || path.join(ROOT, "node_modules/.bin/tsc"), timeout = 30000,
    idleMs = +(process.env.APEX_LSP_IDLE_MS || 10 * 60000) } = {}) {
    this.root = root; this.src = src; this.anchor = anchor; this.cmd = cmd; this.timeout = timeout; this.idleMs = idleMs; this.idle = null; this.proc = null; this.ready = null;
    this.open = new Map(); this.mtimes = new Map(); this.lines = new Map(); this.outside = new Map(); this.syms = new Map(); this.configs = null; this.generation = 0;
    this.memberSummaries = new Map();
  }
  start() {
    if (this.ready) return this.ready;
    const proc = this.proc = spawn(this.cmd, ["--lsp", "--stdio"], { cwd: this.root, stdio: ["pipe", "pipe", "ignore"] });
    const pending = this.pending = new Map();
    this.seq = 0;
    let buf = Buffer.alloc(0);
    proc.stdout.on("data", d => {
      if (this.proc !== proc) return;   // a retired worker's response cannot satisfy a replacement's request
      buf = Buffer.concat([buf, d]);
      for (;;) {
        const h = buf.indexOf("\r\n\r\n"); if (h < 0) return;
        const len = +(/Content-Length: (\d+)/i.exec(buf.subarray(0, h).toString()) || [])[1];
        if (!(len >= 0)) { buf = buf.subarray(h + 4); continue; }   // a malformed header: drop it, keep reading
        if (buf.length < h + 4 + len) return;
        let m;
        try { m = JSON.parse(buf.subarray(h + 4, h + 4 + len).toString()); } catch { buf = buf.subarray(h + 4 + len); continue; }
        buf = buf.subarray(h + 4 + len);
        // A server request that lands after stop() (a CLI error path, an idle or config restart) is answered on
        // ITS process, or dropped: this.send() threw "tsc --lsp is not running" as an uncaught crash (2026-11-20).
        if (m.method && m.id != null) {
          if (proc.stdin.destroyed) continue;
          try { this.send({ jsonrpc: "2.0", id: m.id, result: m.method === "workspace/configuration" ? (m.params?.items || []).map(() => null) : null }); } catch { /* stopped meanwhile */ }
        }
        else if (m.id != null && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
      }
    });
    const died = Error("tsc --lsp exited");
    proc.stdin.on("error", () => {});   // EPIPE to a dead tsc surfaces as "exited" on the pending requests, never as a crash
    const fail = () => { for (const r of pending.values()) r({ error: { message: died.message } }); pending.clear(); if (this.proc === proc) this.reset(); };
    proc.on("exit", fail);
    proc.on("error", e => { died.message = `tsc --lsp failed to start: ${e.message} (npm install?)`; fail(); });
    const root = pathToFileURL(this.root).href;
    return this.ready = (async () => {
      await this.request("initialize", { processId: process.pid, rootUri: root, capabilities: { textDocument: { hover: { contentFormat: ["markdown", "plaintext"] }, documentSymbol: { hierarchicalDocumentSymbolSupport: true } } }, workspaceFolders: [{ uri: root, name: path.basename(this.root) }] });
      this.notify("initialized", {});
      this.scan(true);
      this.ensureOpen(this.anchor);
    })().catch(e => { if (this.proc === proc) { this.kill(); this.reset(); } throw Error(died.message !== "tsc --lsp exited" ? died.message : e.message); });
  }
  // Forget the server process (it exited, failed to start, or was stopped): the next call starts a fresh one.
  reset() { this.proc = null; this.ready = null; this.open.clear(); this.syms.clear(); this.lines.clear(); this.generation++; }
  kill() { const p = this.proc; if (p && p.exitCode === null && !p.killed) { try { this.notify("exit", null); } catch { /* closed */ } p.kill(); } }
  rel(uri) { return path.relative(this.root, fileURLToPath(uri)); }
  // A repo-relative path for a caller's `file`, refused outside the workspace root.
  inRoot(file) {
    const f = path.relative(this.root, path.resolve(this.root, file));
    if (f.startsWith("..") || path.isAbsolute(f)) throw Error(`file must be inside the workspace: ${file}`);
    if (!fs.existsSync(path.join(this.root, f))) throw Error(`no such file: ${file}`);
    // Lexical containment is not enough: a symlink inside the root can point anywhere (#10823).
    const real = path.relative(fs.realpathSync(this.root), fs.realpathSync(path.join(this.root, f)));
    if (real === ".." || real.startsWith(`..${path.sep}`) || path.isAbsolute(real)) throw Error(`file must be inside the workspace: ${file} (a symlink resolves outside it)`);
    return f;
  }
  uriOf(file) { return pathToFileURL(path.resolve(this.root, file)).href; }
  send(o) {
    if (!this.proc || this.proc.stdin.destroyed) throw Error("tsc --lsp is not running");
    const s = JSON.stringify(o); this.proc.stdin.write(`Content-Length: ${Buffer.byteLength(s)}\r\n\r\n${s}`);
  }
  notify(method, params) { this.send({ jsonrpc: "2.0", method, params }); }
  async request(method, params) {
    const result = await this.rawRequest(method, params);
    if (method !== "textDocument/references" || (result != null && !Array.isArray(result))) return result;
    return this.withLexicalRefs(params, result || []);
  }
  withLexicalRefs(params, result) {
    let file;
    try { file = this.rel(params.textDocument.uri); } catch { return result; }
    if (!/\.(?:js|mjs|cjs)$/.test(file) || !this.mtimes.has(file)) return result;
    const t = this.textOf(file), line = t.lines[params.position.line];
    if (line == null) return result;
    let col = params.position.character;
    while (col > 0 && /[\w$]/.test(line[col - 1])) col--;
    const variable = this.lexicalRefs(file).get(t.starts[params.position.line] + col);
    if (!variable || !variable.scope || variable.scope.type === "global") return result;
    const uri = params.textDocument.uri, have = new Set(result.filter(r => r.uri === uri).map(r => `${r.range.start.line}:${r.range.start.character}`));
    const declared = new Set(variable.identifiers.map(id => id.range[0])), added = [];
    const ids = [...(params.context?.includeDeclaration === false ? [] : variable.identifiers), ...variable.references.map(r => r.identifier)];
    for (const id of ids) {
      if (params.context?.includeDeclaration === false && declared.has(id.range[0])) continue;
      const start = { line: id.loc.start.line - 1, character: id.loc.start.column }, key = `${start.line}:${start.character}`;
      if (have.has(key)) continue;
      have.add(key);
      added.push({ uri, range: { start, end: { line: id.loc.end.line - 1, character: id.loc.end.column } } });
    }
    if (added.length) this.lexicalAdded = (this.lexicalAdded || 0) + added.length;
    return added.length ? [...result, ...added] : result;
  }
  rawRequest(method, params) {
    return new Promise((resolve, reject) => {
      const { proc, pending } = this;
      if (!proc) return reject(Error("tsc --lsp is not running"));
      const id = ++this.seq;
      // A tsc that misses one request is hung (B3, 2026-11-20: every later call waited out the same 30 s). Kill it,
      // so the next call starts a fresh server instead of queueing behind the stuck one.
      const t = setTimeout(() => {
        pending.delete(id);
        if (this.proc === proc) { this.kill(); this.reset(); }
        reject(Error(`${method} timed out after ${this.timeout} ms; tsc --lsp was restarted, so retry the call`));
      }, this.timeout);
      pending.set(id, m => { clearTimeout(t); m.error ? reject(Error(m.error.message)) : resolve(m.result); });
      try { this.send({ jsonrpc: "2.0", id, method, params }); } catch (e) { clearTimeout(t); pending.delete(id); reject(e); }
    });
  }
  // Working-tree freshness: stat every js/ file, tell the server what moved.
  scan(first = false) {
    const seen = new Set(), changes = [];
    for (const f of [...walk(this.root, this.src), ...(fs.existsSync(path.join(this.root, "types")) ? walk(this.root, "types") : [])]) {
      seen.add(f);
      let m;
      try { m = sourceStamp(fs.statSync(path.join(this.root, f))); } catch { continue; }   // deleted mid-walk
      const was = this.mtimes.get(f);
      if (was === m) continue;
      this.mtimes.set(f, m); this.lines.delete(f);
      this.memberSummaries.delete(f);
      if (first) continue;
      changes.push({ uri: this.uriOf(f), type: was === undefined ? 1 : 2 });
      if (this.open.has(f)) { this.notify("textDocument/didClose", { textDocument: { uri: this.uriOf(f) } }); this.open.delete(f); }
    }
    for (const f of [...this.mtimes.keys()]) if (!seen.has(f)) {
      this.mtimes.delete(f); this.lines.delete(f); this.syms.delete(f); this.memberSummaries.delete(f);
      if (this.open.has(f)) { this.notify("textDocument/didClose", { textDocument: { uri: this.uriOf(f) } }); this.open.delete(f); }
      changes.push({ uri: this.uriOf(f), type: 3 });
    }
    // Files a query read outside the walk (tools/, tests/) go stale the same way (#16086). They stay out of
    // `mtimes`, which lists the project's own files.
    for (const f of new Set([...this.lines.keys(), ...this.open.keys()])) if (!seen.has(f)) {
      let m = null;
      try { m = sourceStamp(fs.statSync(path.join(this.root, f))); } catch { /* deleted: drop the cached copy */ }
      if (m !== null && this.outside.get(f) === m) continue;
      if (m === null) this.outside.delete(f); else this.outside.set(f, m);
      this.lines.delete(f); this.memberSummaries.delete(f);
      if (this.open.delete(f)) this.notify("textDocument/didClose", { textDocument: { uri: this.uriOf(f) } });
    }
    if (changes.length) this.notify("workspace/didChangeWatchedFiles", { changes });
  }
  ensureOpen(file) {
    if (this.open.has(file)) return this.open.get(file);
    this.notify("textDocument/didOpen", { textDocument: { uri: this.uriOf(file), languageId: /\.ts$/.test(file) ? "typescript" : "javascript", version: 1, text: fs.readFileSync(path.join(this.root, file), "utf8") } });
    this.open.set(file, 1);
    return 1;
  }
  astOf(file) {
    const t = this.textOf(file);
    if (t.ast === undefined) {
      try { t.ast = parse(t.text, { ecmaVersion: "latest", sourceType: "script", loc: true, range: true }); }
      catch { t.ast = null; } // Invalid syntax cannot justify an invented fallback.
    }
    return t.ast;
  }
  // Resolve identifier occurrences to their lexical variables. A null value is
  // an unresolved script-global reference; a parameter/block binding is a
  // concrete variable. Text fallback may only treat the former as window.Head.
  lexicalRefs(file) {
    const t = this.textOf(file);
    if (t.lexicalRefs !== undefined) return t.lexicalRefs;
    const refs = new Map(), ast = this.astOf(file);
    if (!ast) return t.lexicalRefs = refs;
    try {
      const manager = analyze(ast, { ecmaVersion: 2024, sourceType: "script", optimistic: true, ignoreEval: true });
      for (const scope of manager.scopes) {
        for (const variable of scope.variables) for (const id of variable.identifiers) refs.set(id.range[0], variable);
        for (const ref of scope.references) refs.set(ref.identifier.range[0], ref.resolved || null);
      }
      for (const ref of manager.globalScope?.through || []) refs.set(ref.identifier.range[0], null);
    } catch { /* Invalid/incomplete scope data cannot justify a fallback match. */ }
    return t.lexicalRefs = refs;
  }
  isGlobalHead(file, node, head) {
    if (node?.type === "MemberExpression" && node.object?.type === "Identifier" && GLOBAL_OBJECT_NAMES.includes(node.object.name)) {
      const member = node.computed ? node.property.value : node.property.name;
      return member === head && this.isGlobalHead(file, node.object, node.object.name);
    }
    if (node?.type !== "Identifier" || node.name !== head) return false;
    const refs = this.lexicalRefs(file);
    return refs.has(node.range[0]) && refs.get(node.range[0]) === null;
  }
  textLines(file) { return this.textOf(file).lines; }
  textOf(file) {
    if (!this.lines.has(file)) {
      const text = fs.readFileSync(path.join(this.root, file), "utf8"), starts = [0];
      for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
      this.lines.set(file, { text, lines: text.split("\n"), starts, mask: null });
    }
    return this.lines.get(file);
  }
  // Is this position inside a comment, string, template text or regex (file-wide state)?
  nonCode(file, line0, col0) {
    const t = this.textOf(file);
    t.mask ??= codeMask(t.text);
    return !!t.mask[t.starts[line0] + col0];
  }
  // Offset in a file's text → { line0, col0 } (binary search over line starts).
  posOf(file, off) {
    const { starts } = this.textOf(file);
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= off) lo = mid; else hi = mid - 1; }
    return { line0: lo, col0: off - starts[lo] };
  }
  tag(file, line0, col0) {
    const t = this.textOf(file);
    if (!t.memberTags) {
      t.memberTags = new Map();
      visitParents(this.astOf(file), (node, parents) => {
        if (node.type !== "MemberExpression") return;
        const parent = parents.at(-1);
        if (parent?.type === "AssignmentExpression" && parent.left === node) {
          if (parent.operator === "=" && this.commonJsMember(file, node)) {
            const exports = this.commonJsExports(file);
            for (const token of [node.object, node.property]) {
              const offset = token.range[0] + quotedKeyOffset(token);
              if (exports.at.get(offset)?.write === parent) t.memberTags.set(offset, "def");
            }
          }
          return;
        }
        const tag = parent?.type === "VariableDeclarator" && parent.init === node ? "alias"
          : "use";
        t.memberTags.set(node.property.range[0] + quotedKeyOffset(node.property), tag);
      });
    }
    const memberTag = t.memberTags.get(t.starts[line0] + col0);
    if (memberTag) return memberTag;
    const lines = this.textLines(file);
    return classify(lines[line0] || "", col0, lines.slice(line0 + 1, line0 + 9).join("\n"));
  }
  // `call` when the name (or the member expression ending in it) is a callee: `f()`, `M.f()`, `new F`.
  useKind(file, line0, col0) {
    const t = this.textOf(file);
    if (!t.callees) {
      t.callees = new Set();
      visit(this.astOf(file), n => {
        if (n.type !== "CallExpression" && n.type !== "NewExpression") return;
        const member = n.callee.type === "MemberExpression" ? n.callee : null;
        const id = member?.property || n.callee, quote = quotedKeyOffset(id);
        if (member?.computed ? quote : id.type === "Identifier") t.callees.add(id.range[0] + quote);
      });
    }
    return t.callees.has(t.starts[line0] + col0) ? "call" : "other";
  }
  // `file:line:col  [tag] source`, the source clipped to ~120 chars around the match.
  row(file, line0, col0, tag = true, { where = null, source = true } = {}) {
    const raw = this.textLines(file)[line0] || "", lead = raw.length - raw.trimStart().length;
    let text = raw.trim(), c = Math.max(0, col0 - lead);
    if (text.length > 120) {
      const from = Math.max(0, Math.min(c - 50, text.length - 120));
      text = (from > 0 ? "…" : "") + text.slice(from, from + 120) + (from + 120 < text.length ? "…" : "");
    }
    return `${file}:${line0 + 1}:${col0 + 1}  ${tag ? `[${this.tag(file, line0, col0)}] ` : ""}${where ? `(${where})${source ? "  " : ""}` : ""}${source ? text : ""}`.trimEnd();
  }
  configSnapshot() {
    return new Map([...configFiles(this.root, this.src)].map(f => [f, fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null]));
  }
  configChanged() {
    const next = this.configSnapshot(), before = this.configs;
    this.configs = next;
    return before !== null && (before.size !== next.size || [...next].some(([f, text]) => before.get(f) !== text));
  }
  async prepare() {
    clearTimeout(this.idle);
    if (this.configChanged()) this.stopCompiler();
    await this.start(); this.scan();
  }

  // ── Structure: documentSymbol trees, cached until the file changes on disk ──
  async outlineOf(file) {
    const m = this.mtimes.get(file) ?? sourceStamp(fs.statSync(path.join(this.root, file))), generation = this.generation, hit = this.syms.get(file);
    if (hit && hit.m === m && hit.generation === generation) return hit.promise;
    this.ensureOpen(file);
    const entry = { m, generation };
    // Publish before dispatch so every row in a cold page shares this request.
    entry.promise = Promise.resolve().then(() => this.request("textDocument/documentSymbol", { textDocument: { uri: this.uriOf(file) } }))
      .then(tree => tree || []).catch(error => {
        if (this.syms.get(file) === entry) this.syms.delete(file);
        throw error;
      });
    this.syms.set(file, entry);
    return entry.promise;
  }
  // The symbols whose range holds a line or position, outermost first.
  chain(tree, line0, col0 = -1) {
    const out = [];
    for (let nodes = tree; nodes?.length;) {
      const n = nodes.find(({ range: { start, end } }) => start.line <= line0 && line0 <= end.line &&
        (col0 < 0 || ((start.line < line0 || start.character <= col0) && (line0 < end.line || col0 < end.character))));
      if (!n) break;
      out.push(n); nodes = n.children;
    }
    return out;
  }
  // "GameHud › updateDash": the named functions, and the globals holding them, around a line.
  // A declaration row stops at its parent: `function ping` inside Alpha reads (Alpha).
  async where(file, line0, col0 = -1) {
    const labels = this.chain(await this.outlineOf(file), line0, col0)
      .filter(n => !(n.selectionRange.start.line === line0 && n.selectionRange.start.character === col0))
      .filter(n => n.name !== "<function>" && (FN_KINDS.has(n.kind) || n.children?.some(c => c.name === "<function>")))
      .map(n => n.name);
    if (!labels.length) return "top level";
    return labels.length > 3 ? `${labels[0]} › … › ${labels.slice(-2).join(" › ")}` : labels.join(" › ");
  }
  // Stable lexical owner for caller grouping. documentSymbol omits variable-bound
  // arrows and does not distinguish same-named methods on different object literals.
  lexicalOwner(file, line0, col0 = 0) {
    const t = this.textOf(file);
    if (!t.ownerFrames) {
      const frames = [];
      visitParents(this.astOf(file), (n, parents) => {
        if (!["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"].includes(n.type)) return;
        const parent = parents.at(-1), grand = parents.at(-2);
        // `(async function () { … })();` wrapping a whole file (game.js) is no caller: it prefixed every game.js
        // row with "callback ›" (2026-11-20).
        if (parent?.type === "CallExpression" && parent.callee === n && grand?.type === "ExpressionStatement" && parents.at(-3)?.type === "Program") return;
        let name = n.id?.name || "";
        if (!name && parent?.type === "VariableDeclarator" && parent.id.type === "Identifier") name = parent.id.name;
        if (!name && parent?.type === "Property") {
          name = String(parent.key.name ?? parent.key.value ?? "method");
          if (grand?.type === "ObjectExpression") {
            const holder = parents.at(-3);
            if (holder?.type === "VariableDeclarator" && holder.id.type === "Identifier") name = `${holder.id.name} › ${name}`;
          }
        }
        if (!name && parent?.type === "MethodDefinition") {
          name = String(parent.key.name ?? parent.key.value ?? "method");
          const cls = [...parents].reverse().find(x => ["ClassDeclaration", "ClassExpression"].includes(x.type));
          if (cls?.id?.name) name = `${cls.id.name} › ${name}`;
        }
        if (!name && parent?.type === "CallExpression") {
          if (parent.callee === n && grand?.type === "VariableDeclarator" && grand.id.type === "Identifier") name = grand.id.name;
          else {
            const callee = parent.callee, called = callee?.type === "MemberExpression" ? callee.property.name ?? callee.property.value : callee?.name;
            name = called ? `${called}() callback` : "callback";
          }
        }
        frames.push({ name: name || "anonymous", key: `${n.loc.start.line}:${n.loc.start.column}`, start: n.range[0], end: n.range[1] });
      });
      t.ownerFrames = frames;
    }
    const off = t.starts[line0] + col0;
    const frames = t.ownerFrames.filter(n => n.start <= off && off <= n.end);
    const names = frames.map(x => x.name);
    return { label: names.length ? names.join(" › ") : "top level", key: frames.map(x => x.key).join("/") || "top" };
  }
  // Return the local binding introduced by an alias row. This covers both
  // `const f = Head.member` and `const { member: f } = Head` without parsing text.
  aliasBindingAt(file, line0, col0) {
    const at = n => n?.loc && n.loc.start.line - 1 <= line0 && n.loc.end.line - 1 >= line0 &&
      (n.loc.start.line - 1 !== line0 || n.loc.start.column <= col0) && (n.loc.end.line - 1 !== line0 || n.loc.end.column >= col0);
    let declarator = null;
    visit(this.astOf(file), n => {
      if (n.type !== "VariableDeclarator" || !at(n)) return;
      // A module's IIFE declarator also contains every alias inside its body.
      // The smallest containing declarator introduces the queried binding.
      if (!declarator || n.range[1] - n.range[0] < declarator.range[1] - declarator.range[0]) declarator = n;
    });
    let binding = null;
    if (declarator) {
      if (declarator.id.type === "Identifier") binding = declarator.id;
      if (declarator.id.type === "ObjectPattern") for (const p of declarator.id.properties) {
        if (p.type !== "Property" || !at(p.key)) continue;
        const value = p.value.type === "AssignmentPattern" ? p.value.left : p.value;
        if (value.type === "Identifier") binding = value;
      }
    }
    return binding && { name: binding.name, line: binding.loc.start.line - 1, character: binding.loc.start.column };
  }
  // Map an IIFE return shorthand back to its public `Head.member` spelling.
  exportedMemberAt(file, line0, col0) {
    let symbol = null;
    visitParents(this.astOf(file), (n, parents) => {
      if (symbol || n.type !== "Property" || n.computed || n.key.loc.start.line - 1 !== line0 ||
        col0 < n.key.loc.start.column || col0 > n.key.loc.end.column) return;
      const member = n.key.name ?? n.key.value;
      const declarator = [...parents].reverse().find(x => x.type === "VariableDeclarator" && x.id.type === "Identifier");
      if (declarator && member) symbol = `${declarator.id.name}.${member}`;
    });
    return symbol;
  }
  // The source of the symbol declared at a position (a function body, an object, a const), capped.
  async bodyAt(file, { line, character }, maxLines = BODY_LINES) {
    const t = this.textOf(file);
    const cjs = this.commonJsExports(file).at.get(t.starts[line] + character)?.write;
    let from, to;
    if (cjs) { from = cjs.loc.start.line - 1; to = cjs.loc.end.line - 1; }
    else {
      const ch = this.chain(await this.outlineOf(file), line, character);
      const node = [...ch].reverse().find(n => n.selectionRange.start.line === line) || ch.at(-1);
      if (!node) return null;
      from = node.range.start.line; to = node.range.end.line;
    }
    const lines = t.lines, n = to - from + 1, shown = Math.min(n, maxLines);
    return lines.slice(from, from + shown).map((text, i) => `${String(from + i + 1).padStart(6)}  ${text}`).join("\n")
      + (n > shown ? `\n        … ${n - shown} more lines (maxLines)` : "");
  }
  // Resolve public object properties by their actual lexical bindings. Keep all
  // overwrite candidates for definitions; an outline uses the union of keys.
  objectMembers(file, node, seen = new Set()) {
    if (!node || seen.has(node)) return { nodes: [], uncertain: true };
    seen = new Set(seen).add(node);
    if (node.type === "Identifier") {
      const variable = this.lexicalRefs(file).get(node.range[0]);
      const declarations = variable?.defs?.filter(d => d.type === "Variable" && d.node?.init && d.node.range[0] < node.range[0]) || [];
      if (declarations.length !== 1) return { nodes: [], uncertain: true };
      const result = this.objectMembers(file, declarations[0].node.init, seen);
      return { nodes: result.nodes, uncertain: result.uncertain || !!variable.references?.some(r => r.isWrite?.() && !r.init) };
    }
    if (node.type === "ObjectExpression") {
      const nodes = []; let uncertain = false;
      for (const prop of node.properties) {
        if (prop.type === "Property" && !prop.computed) nodes.push(prop);
        else if (prop.type === "SpreadElement") {
          const result = this.objectMembers(file, prop.argument, seen);
          nodes.push(...result.nodes); uncertain = true;
        } else uncertain = true;
      }
      return { nodes, uncertain };
    }
    const fn = iife(node);
    if (fn) {
      const values = fn.body.type === "BlockStatement" ? fn.body.body.filter(n => n.type === "ReturnStatement").map(n => n.argument) : [fn.body];
      const results = values.map(value => this.objectMembers(file, value, seen));
      return { nodes: results.flatMap(r => r.nodes), uncertain: !values.length || results.some(r => r.uncertain) };
    }
    if (node.type === "CallExpression" && objectName(node.callee) === "Object.freeze" && node.arguments.length === 1)
      return this.objectMembers(file, node.arguments[0], seen);
    if (node.type === "CallExpression" && objectName(node.callee) === "Object.assign") {
      const results = node.arguments.map(arg => this.objectMembers(file, arg, seen));
      return { nodes: results.flatMap(r => r.nodes), uncertain: results.some(r => r.uncertain) };
    }
    return { nodes: [], uncertain: true };
  }
  moduleDeclarations(file, name) {
    return (this.astOf(file)?.body || []).filter(n => n.type === "VariableDeclaration")
      .flatMap(n => n.declarations).filter(n => n.id.type === "Identifier" && n.id.name === name);
  }
  memberProperties(file, declaration, name) {
    return this.objectMembers(file, declaration.init).nodes.filter(p => String(p.key.name ?? p.key.value) === name);
  }
  propertyTarget(file, property) {
    if (property.value.type === "Identifier") {
      const variable = this.lexicalRefs(file).get(property.value.range[0]);
      const definitions = variable?.defs?.filter(d => d.node?.id?.type === "Identifier") || [];
      if (definitions.length === 1) return definitions[0].node.id;
    }
    return property.key;
  }
  commonJsMember(file, node) {
    if (node?.type !== "MemberExpression" || node.optional || !/\.(?:c)?js$/.test(file)) return null;
    const key = n => {
      if (n?.type !== "MemberExpression" || n.optional) return null;
      if (!n.computed) return n.property.name;
      return n.property.type === "Literal" && typeof n.property.value === "string" ? n.property.value : null;
    };
    const name = key(node);
    if (name == null) return null;
    const moduleExports = n => key(n) === "exports" && this.isGlobalHead(file, n.object, "module");
    if (moduleExports(node)) return { name: null, shorthand: false };
    if (moduleExports(node.object)) return { name, shorthand: false };
    if (this.isGlobalHead(file, node.object, "exports")) return { name, shorthand: true };
    return null;
  }
  commonJsExports(file) {
    const t = this.textOf(file);
    if (t.commonJsExports) return t.commonJsExports;
    const at = new Map(), writes = [];
    t.commonJsExports = { at, writes };
    if (!/\.(?:c)?js$/.test(file) || !(t.text.includes("module") || t.text.includes("exports"))) return t.commonJsExports;
    const members = [];
    let replaced = false, moduleRebound = false, exportsRebound = false;
    visitParents(this.astOf(file), (node, parents) => {
      if (node.type === "AssignmentExpression") {
        moduleRebound ||= this.isGlobalHead(file, node.left, "module");
        exportsRebound ||= this.isGlobalHead(file, node.left, "exports");
      }
      const member = this.commonJsMember(file, node);
      if (!member) return;
      const parent = parents.at(-1);
      const write = parent?.type === "AssignmentExpression" && parent.left === node ? parent : null;
      if (member.name === null && write) replaced = true;
      members.push({ ...member, node, write: write?.operator === "=" ? write : null });
    });
    if (moduleRebound) return t.commonJsExports;
    for (const member of members) {
      if (member.shorthand && (replaced || exportsRebound)) continue;
      const { name, node, write } = member;
      at.set(node.property.range[0] + quotedKeyOffset(node.property), member);
      if (name === null) {
        at.set(node.object.range[0], member);
        if (write) writes.push(write);
      }
    }
    return t.commonJsExports;
  }
  commonJsTargets({ file, line0, col0 }) {
    const { at, writes } = this.commonJsExports(file), member = at.get(this.textOf(file).starts[line0] + col0);
    if (!member) return [];
    const assignments = member.write ? [member.write] : member.name === null ? writes : [];
    return [...new Set(assignments.map(assign => {
      const key = assign.left.property;
      return member.name === null ? key : this.propertyTarget(file, { key, value: assign.right });
    }))].map(target => {
      const range = { start: { line: target.loc.start.line - 1, character: target.loc.start.column + quotedKeyOffset(target) } };
      return { uri: this.uriOf(file), range };
    });
  }
  exportsIn(file, range) {
    let initializer = null;
    for (const declaration of (this.astOf(file)?.body || []).filter(n => n.type === "VariableDeclaration").flatMap(n => n.declarations)) {
      const fn = iife(declaration.init);
      if (fn && fn.loc.start.line - 1 === range.start.line && fn.loc.start.column === range.start.character) initializer = declaration.init;
    }
    if (!initializer) visit(this.astOf(file), n => {
      const fn = iife(n);
      if (fn && fn.loc.start.line - 1 === range.start.line && fn.loc.start.column === range.start.character) initializer = n;
    });
    const result = this.objectMembers(file, initializer);
    const names = new Set(result.nodes.map(p => String(p.key.name ?? p.key.value)));
    names.uncertain = result.uncertain;
    names.properties = result.nodes;
    return names;
  }
  moduleOutline(file, roots, all, row) {
    const { text, starts } = this.textOf(file), explicit = file.endsWith(".mjs");
    if (!explicit && (!file.endsWith(".js") || !/\b(?:import|export)\b/.test(text))) return null;
    let body;
    try { body = parse(text, { ecmaVersion: "latest", sourceType: "module", loc: true }).body; }
    catch { return explicit ? ["ES module export visibility unavailable", ...(all ? roots.map(r => row(r, "")) : [])] : null; }
    if (!explicit && !body.some(st => /^(?:Import|Export)/.test(st.type))) return null;
    const exported = [], direct = new Set();
    const label = (id, name, tag, kind = 13) => {
      const start = { line: id.loc.start.line - 1, character: id.loc.start.column };
      exported.push(row({ name, kind, selectionRange: { start, end: start } }, tag));
      for (const root of roots) {
        const position = root.selectionRange.start;
        if (root.name === name && position.line === start.line && position.character === start.character) direct.add(root);
      }
    };
    for (const st of body) {
      if (st.type === "ExportDefaultDeclaration") label(st.declaration, "default", "[export]");
      else if (st.type === "ExportAllDeclaration") label(st, st.exported?.name ?? `* from ${JSON.stringify(st.source.value)}`, "[re-export]");
      else if (st.type === "ExportNamedDeclaration") {
        for (const spec of st.specifiers) label(spec.exported, spec.exported.name ?? spec.exported.value, st.source ? "[re-export]" : "[export]");
      }
      if (!st.type.startsWith("Export") || !st.declaration) continue;
      for (const root of roots) {
        const { line, character } = root.selectionRange.start, off = starts[line] + character;
        const start = st.declaration.loc.start, end = st.declaration.loc.end;
        if (off < starts[start.line - 1] + start.column || off >= starts[end.line - 1] + end.column) continue;
        direct.add(root);
        if (st.type === "ExportNamedDeclaration") exported.push(row(root, "[export]"));
      }
    }
    const internal = roots.filter(root => !direct.has(root));
    const internalRows = root => [row(root, ""), ...(root.children || []).flatMap(internalRows)];
    return [`ES module: ${exported.length} exports, ${internal.length} internal declarations`, ...exported,
      ...(all ? internal.flatMap(internalRows) : internal.length ? ["  … all: true lists internal declarations"] : [])];
  }
  // A module's members (an IIFE's inner declarations, or an object literal's keys), exported first.
  async outline({ file, symbol, all = false, offset = 0, limit = MAX_ROWS, concise = false }, prepare = () => this.prepare()) {
    await prepare();
    const paginate = (heading, rows) => {
      const member = r => /^  /.test(r);
      const memberIdx = rows.map((r, i) => i).filter(i => member(rows[i]));
      const pageableIdx = memberIdx.length ? memberIdx : rows.map((_, i) => i);
      const pageable = memberIdx.length ? member : () => true;
      const total = pageableIdx.length;
      if (offset > 0 && offset >= total) return `${heading}\noffset ${offset} is past the last of ${total} rows`;
      const pageIdx = pageableIdx.slice(offset, offset + limit);
      if (!pageIdx.length) return `${heading}\noffset ${offset} is past the last of ${total} rows`;
      let start = pageIdx[0];
      while (start > 0 && !pageable(rows[start - 1])) start--;
      const end = pageIdx[pageIdx.length - 1];
      const body = rows.slice(start, end + 1);
      const shown = pageIdx.length;
      return `${heading}\n${body.join("\n")}${total > offset + shown ? `\n… ${total - offset - shown} more rows (offset: ${offset + shown})` : ""}`;
    };
    if (symbol && !file) {
      const declarations = this.repeatedIifeDecl(symbol, true);
      if (declarations.length > 1) {
        const rows = [];
        for (const declaredFile of new Set(declarations.map(d => d.file))) {
          const section = await this.outlineRows({ file: declaredFile, symbol, all, concise });
          rows.push(section.file);
          for (const row of section.rows) if (row !== section.file) rows.push(row);
        }
        return paginate(`multiple declarations of ${symbol}; runtime load order may determine the implementation`, rows);
      }
    }
    const outline = await this.outlineRows({ file, symbol, all, concise });
    return paginate(outline.file, outline.rows);
  }
  async outlineRows({ file, symbol, all, concise }) {
    let f = file && path.relative(this.root, path.resolve(this.root, file)), roots, only = null;
    if (symbol) {
      const g = this.windowDecl(symbol);
      if (file) { f = this.inRoot(file); roots = (await this.outlineOf(f)).filter(r => r.name === symbol); }
      else if (g?.kind === "window") { f = g.file; only = symbol; roots = await this.outlineOf(f); }
      else {
        const hit = (await this.symbols(symbol)).find(x => x.name === symbol && !x.containerName && (!file || this.rel(x.location.uri) === f));
        if (!hit) throw Error(`symbol not found: ${symbol} (lsp_symbols for a prefix)`);
        f = this.rel(hit.location.uri);
        roots = this.chain(await this.outlineOf(f), hit.location.range.start.line).slice(0, 1);
      }
    } else {
      f = this.inRoot(file);
      roots = await this.outlineOf(f);
    }
    const lines = this.textLines(f);
    const sig = n => { const t = (lines[n.selectionRange.start.line] || "").trim(); return t.length > 90 ? t.slice(0, 89) + "…" : t; };
    const row = (n, tag) => `  ${tag.padEnd(8)} ${n.name}  ${KIND[n.kind] || n.kind}  :${n.selectionRange.start.line + 1}${concise ? "" : `  ${sig(n)}`}`;
    // Functions first (the interface), then values; members declared on one line share a row.
    const isFn = m => m.assignedFunction ?? (FN_KINDS.has(m.kind) || /^\s*[:=]\s*(async\s*)?(function\b|\([^)]*\)\s*=>|[\w$]+\s*=>)/.test((lines[m.selectionRange.start.line] || "").slice(m.selectionRange.end.character)));
    const rowsOf = (ms, tag) => {
      const byLine = new Map();
      for (const m of [...ms].sort((a, b) => (isFn(b) - isFn(a)) || a.selectionRange.start.line - b.selectionRange.start.line)) {
        const k = m.selectionRange.start.line;
        if (byLine.has(k)) byLine.get(k).names.push(m.name); else byLine.set(k, { m, names: [m.name] });
      }
      return [...byLine.values()].map(({ m, names }) => row({ ...m, name: names.join(", "), kind: isFn(m) && !FN_KINDS.has(m.kind) ? 12 : m.kind }, tag));
    };
    const moduleRows = !symbol && this.moduleOutline(f, roots, all, row);
    if (moduleRows) return { file: f, rows: moduleRows };
    const out = [], group = (title, members, exported, showRest, assigned) => {
      const descendants = [];
      const collect = nodes => { for (const node of nodes) { descendants.push(node); collect(node.children || []); } };
      collect(members);
      const positionKey = n => `${n.selectionRange.start.line}:${n.selectionRange.start.character}`;
      let ex = exported.properties ? [...new Map(exported.properties.map(property => {
        const target = this.propertyTarget(f, property), name = String(property.key.name ?? property.key.value);
        const start = { line: target.loc.start.line - 1, character: target.loc.start.column };
        const original = descendants.find(n => n.selectionRange.start.line === start.line && n.selectionRange.start.character === start.character);
        const binding = property.value.type === "Identifier" ? this.lexicalRefs(f).get(property.value.range[0])?.defs?.[0]?.node : null;
        const value = binding?.type === "VariableDeclarator" ? binding.init : binding || property.value;
        const functionValue = ["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"].includes(value?.type);
        const range = { start, end: { line: target.loc.end.line - 1, character: target.loc.end.column } };
        return [name, { ...(original || { range, selectionRange: range }), name,
          kind: functionValue ? 12 : original?.kind || (property.value.type === "Identifier" ? 13 : 7) }];
      })).values()] : members.filter(m => exported.has(m.name));
      const publicPositions = new Set(ex.map(positionKey));
      if (assigned?.size) ex = [...ex.filter(m => !assigned.has(m.name)), ...assigned.values()];
      const rest = members.filter(m => !publicPositions.has(positionKey(m)));
      out.push(`${title}: ${ex.length} exported, ${rest.length} internal${exported.uncertain ? " (export shape includes unresolved or spread sources)" : ""}`);
      out.push(...rowsOf(ex, "[export]"));
      const listed = showRest ? rest : all ? rest : [];
      out.push(...rowsOf(listed, ""));
      if (listed.length < rest.length) out.push(`  … ${rest.length - listed.length} internal (all: true lists them)`);
    };
    // `window.X = { … }` objects: tsgo lists their keys as top-level symbols; regroup them under X.
    const byWin = new Map(), assignments = [];
    for (const stmt of this.astOf(f)?.body || []) {
      const expr = stmt.expression;
      if (expr?.type !== "AssignmentExpression" || expr.operator !== "=") continue;
      const parts = objectName(expr.left).split(".");
      if (parts[0] !== "window" || !parts[1] || parts.length > 3) continue;
      const [, name, member] = parts, i = stmt.loc.start.line - 1;
      if (!byWin.has(name)) byWin.set(name, { i, members: [], assigned: new Map() });
      const entry = byWin.get(name);
      if (member) {
        const key = expr.left.property.loc;
        const range = { start: { line: key.start.line - 1, character: key.start.column }, end: { line: key.end.line - 1, character: key.end.column } };
        const assignedFunction = ["FunctionExpression", "ArrowFunctionExpression"].includes(expr.right.type);
        entry.assigned.set(member, { name: member, kind: assignedFunction ? 12 : 7, selectionRange: range, range, assignedFunction });
      }
      assignments.push({ range: stmt.range, entry, member });
    }
    const starts = this.textOf(f).starts;
    for (const r of roots) {
      const pos = r.selectionRange.start, offset = starts[pos.line] + pos.character;
      const owner = assignments.find(({ range }) => range[0] <= offset && offset < range[1]);
      if (owner) {
        if (!owner.member) owner.entry.members.push(r);
        continue;
      }
      if (only) continue;
      const fn = r.name === "<function>" ? r : r.children?.find(c => c.name === "<function>");
      const members = fn ? (fn.children || []) : FN_KINDS.has(r.kind) ? [] : (r.children || []);
      if (!members.length) { out.push(row(r, "")); continue; }
      if (r.name === "<function>") {
        // An anonymous top-level IIFE (game.js): nothing is exported; list its functions.
        const fns = members.filter(m => FN_KINDS.has(m.kind));
        // Name the head from the `window.X = …` it assigns at its own top level (tsl-fx.js: window.TLXShaders), #6760.
        const body = iife(this.astOf(f)?.body.find(st => iife(st.expression) && st.expression.callee.range[0] <= starts[r.range.start.line] + r.range.start.character && starts[r.range.start.line] + r.range.start.character <= st.range[1])?.expression)?.body?.body || [];
        const heads = [...new Set(body.map(st => st.expression?.type === "AssignmentExpression" ? objectName(st.expression.left) : "").filter(n => /^window\.[\w$]+$/.test(n)))];
        // A circuit file: `(window.TrackDefs = window.TrackDefs || []).push({ id: "monza", … })`; name the head and the id (#7071).
        for (const st of body) {
          const call = st.expression, tgt = call?.type === "CallExpression" && call.callee?.object;
          if (tgt?.type !== "AssignmentExpression" || !/^window\.[\w$]+$/.test(objectName(tgt.left))) continue;
          const id = call.arguments.map(x => x.properties?.find(pr => pr.key?.name === "id")?.value?.value).find(v => typeof v === "string");
          heads.push(`${objectName(tgt.left)}${id ? ` id=${id}` : ""}`);
        }
        out.push(`(anonymous IIFE${heads.length ? ` → ${heads.join(", ")}` : ""})  :${r.range.start.line + 1}  ${members.length} members, ${fns.length} functions${all ? "" : " (functions listed; all: true lists every member)"}`);
        for (const m of all ? members : fns) out.push(row(m, ""));
        continue;
      }
      group(`${r.name}  :${r.selectionRange.start.line + 1}  ${fn ? "IIFE module" : "object"}`, members, fn ? this.exportsIn(f, fn.range) : new Set(members.map(m => m.name)), false);
    }
    for (const [name, { i, members, assigned }] of byWin) {
      if (symbol && symbol !== name) continue;
      const fn = members.length === 1 && members[0].name === "<function>" ? members[0] : null;   // window.X = (function () { … })()
      if (fn) group(`window.${name}  :${i + 1}  IIFE module`, fn.children || [], this.exportsIn(f, fn.range), false, assigned);
      else group(`window.${name}  :${i + 1}  object`, members, new Set(members.map(m => m.name)), false, assigned);
    }
    return { file: f, rows: out };
  }

  // `overrides` (Map file → text) builds the index from those texts instead of the working tree: the HEAD baseline of
  // diagnose() must see the same restored dependencies the tsc overlay sees (#6490), or a dropped export is "pre-existing".
  memberIndex(overrides = null) {
    const stamp = [...this.mtimes].map(([f, m]) => `${f}:${m}`).join("|");
    if (!overrides?.size && this._memberIndex && this._memberIndexStamp === stamp) return this._memberIndex;
    const summaries = [];
    for (const f of [...this.mtimes.keys()].filter(f => !f.endsWith(".ts")).sort()) {
      const overridden = overrides?.has(f);
      let summary;
      if (!overridden && this.memberSummaries.has(f)) {
        summary = this.memberSummaries.get(f);
      } else {
        let ast;
        try {
          const text = overridden ? overrides.get(f) : fs.readFileSync(path.join(this.root, f), "utf8");
          ast = parse(text, { ecmaVersion: "latest", sourceType: "script" });
        } catch { /* A stale or unparseable file contributes no members. */ }
        summary = ast ? summarizeFile(ast) : null;
        if (!overridden) this.memberSummaries.set(f, summary);
      }
      if (summary) summaries.push(summary);
    }
    const index = buildIndex(summaries);
    if (overrides?.size) return index;
    this._memberIndexStamp = stamp;
    return this._memberIndex = index;
  }
  memberDiagnostics(text, overrides = null) {
    let ast;
    try { ast = parse(text, { ecmaVersion: "latest", sourceType: "script", loc: true, range: true }); } catch { return []; }
    const lines = text.split("\n");
    return checkFile(ast, text, this.memberIndex(overrides)).filter(m => !m.guarded && m.member !== "_stub").map(m => ({ line0: m.line0, col0: m.col0, code: m.called ? "APX1" : "APX2",
      msg: m.called ? `${m.owner}.${m.member}() is called, but no declaration of it defines '${m.member}' (TypeError at run time)` : `${m.owner}.${m.member} is read, but no declaration of it defines '${m.member}' (always undefined)`,
      src: (lines[m.line0] || "").trim() }));
  }
  async diagnosticFileList(config) {
    const { stdout, stderr } = await execFileAsync(this.cmd, ["--listFilesOnly", "--pretty", "false", "--project", config],
      { cwd: this.root, encoding: "utf8", timeout: Math.min(this.timeout, 6000), killSignal: "SIGKILL", maxBuffer: 2 * 1024 * 1024 });
    if (stderr.trim()) throw Error("Cannot verify the compiler file list");
    return stdout.trim().split(/\r?\n/);
  }
  async hasClosedDiagnosticFileList(config, requested, tracked, generated) {
    // Loading the input graph is cheaper than checking the working and HEAD
    // overlays. If the graph is broader than our proof, use ordinary diagnostics.
    const files = await this.diagnosticFileList(config);
    if (!files.includes(requested)) return false;
    const compilerPackage = path.dirname(path.dirname(fs.realpathSync(this.cmd)));
    const nativePackages = path.resolve(compilerPackage, "../@typescript");
    return files.every(f => {
      if (!path.isAbsolute(f) || fs.realpathSync(f) !== f || !fs.lstatSync(f).isFile()) return false;
      const rel = path.relative(this.root, f);
      if (inScope(rel, this.src) || inScope(rel, "types")) return tracked.has(rel) || rel === generated;
      const nativeLib = /^typescript-[^/]+\/lib\/lib\.[\w.-]+\.d\.ts$/.test(path.relative(nativePackages, f));
      const compilerLib = path.dirname(f) === path.join(compilerPackage, "lib") && /^lib\.[\w.-]+\.d\.ts$/.test(path.basename(f));
      return nativeLib || compilerLib;
    });
  }
  async unchangedDiagnosticBaseline(file, head, git) {
    if (head === null || !file.startsWith(`${this.src}/`)) return false;
    try {
      if (fs.realpathSync(git(["rev-parse", "--show-toplevel"]).trim()) !== fs.realpathSync(this.root)) return false;
      const statusArgs = ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=none", "--no-renames"];
      const status = git(statusArgs), dirty = status.split("\0").filter(Boolean);
      // Existing source files outside the included trees can change contents
      // without changing file-resolution topology. Additions, removals, type
      // changes, configs and any compiler-tree modification take the full path.
      if (dirty.some(entry => {
        const rel = entry.slice(3);
        return !/^[ M]{2} /.test(entry) || !/\.[cm]?js$/.test(rel) || inScope(rel, this.src) || inScope(rel, "types");
      })) return false;
      // Status may omit assume-unchanged and sparse paths. Neither implies a worktree identical to HEAD.
      const index = git(["ls-files", "-v", "--stage", "-z"]).split("\0").filter(Boolean);
      if (index.some(entry => !entry.startsWith("H ") || entry.startsWith("H 160000 "))) return false;
      if (index.some(entry => {
        if (!entry.startsWith("H 120000 ")) return false;
        const rel = entry.slice(entry.indexOf("\t") + 1);
        // The source tree's scoped instructions are Markdown symlinks, outside the compiler graph.
        return path.basename(rel) !== "AGENTS.md" && [this.src, "types"].some(dir => rel.startsWith(`${dir}/`));
      })) return false;
      const tracked = new Set(index.filter(entry => entry.startsWith("H 100")).map(entry => entry.slice(entry.indexOf("\t") + 1)));
      if (dirty.some(entry => {
        const rel = entry.slice(3), absolute = path.join(this.root, rel);
        return !tracked.has(rel) || !fs.lstatSync(absolute).isFile() || fs.realpathSync(absolute) !== absolute;
      })) return false;
      const configs = configFiles(this.root, this.src);
      const active = [];
      for (const absolute of configs) {
        if (!fs.existsSync(absolute)) continue; // the alternative root config can be absent
        const rel = path.relative(this.root, absolute);
        if (!tracked.has(rel) || rel.split(path.sep).includes("node_modules") || !fs.lstatSync(absolute).isFile()) return false;
        const config = jsonConfig(fs.readFileSync(absolute, "utf8"), null);
        if (!config || config.references?.length) return false;
        const options = config.compilerOptions || {};
        if (["baseUrl", "paths", "rootDirs", "typeRoots"].some(key => key in options)) return false;
        const scoped = spec => {
          const target = path.relative(this.root, path.resolve(path.dirname(absolute), spec));
          return [this.src, "types"].some(dir => target === dir || target.startsWith(`${dir}/`));
        };
        // The generated-file check below covers only src and types. Unknown or broader include graphs need the compiler.
        if (!config.include && !config.files || ["include", "files"].some(key => config[key] !== undefined &&
          (!Array.isArray(config[key]) || config[key].some(spec => typeof spec !== "string" || !scoped(spec))))) return false;
        const extensions = Array.isArray(config.extends) ? config.extends : config.extends ? [config.extends] : [];
        if (extensions.some(spec => typeof spec !== "string" || !spec.startsWith(".") ||
          !fs.existsSync(resolveConfig(spec, path.dirname(absolute))))) return false;
        active.push(absolute);
      }
      const absolute = path.join(this.root, file);
      if (!active.length || !tracked.has(file) || fs.readFileSync(absolute, "utf8") !== head) return false;
      const ignored = git(["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--", this.src, "types"]).split("\0").filter(Boolean);
      if (ignored.length) {
        // The generated picker script is untracked by design. It can participate only when it matches a fresh render.
        if (ignored.length !== 1 || ignored[0] !== "js/track/circuit-meta.js") return false;
        const { generate } = await import("../gen/gen-circuit-meta.mjs");
        const built = path.join(this.root, ignored[0]);
        if (!fs.lstatSync(built).isFile() || fs.readFileSync(built, "utf8") !== generate({ root: this.root })) return false;
      }
      if (!dirty.length) return true;
      if (active.length !== 1 || path.dirname(active[0]) !== this.root) return false;
      // Package metadata can affect module interpretation without appearing
      // in the compiler's source list. An ignored or aliased manifest is unproven.
      if (fs.existsSync(path.join(this.root, "package.json")) && !tracked.has("package.json")) return false;
      return await this.hasClosedDiagnosticFileList(active[0], absolute, tracked, ignored[0]) && git(statusArgs) === status;
    } catch { return false; }
  }
  async externalDiagnosticChange(file, changed, configs) {
    const outside = changed.filter(other => other !== file &&
      (sourceLanguage(other) || other.endsWith(".json")) &&
      !configs.has(path.resolve(this.root, other)) &&
      !inScope(other, this.src) && !inScope(other, "types"));
    if (!outside.length) return false;
    // Absent inputs could have been in the HEAD graph. Package metadata and
    // project settings can change resolution without appearing in the file list.
    try {
      const targets = outside.map(other => path.join(this.root, other));
      if (targets.some(target => path.basename(target) === "package.json" ||
          !fs.lstatSync(target).isFile() || fs.realpathSync(target) !== target)) return true;
      const rootConfigs = [...configs].filter(config => path.dirname(config) === this.root &&
        /^(?:js|ts)config\.json$/.test(path.basename(config)) && fs.existsSync(config));
      if (rootConfigs.length !== 1 || [...configs].some(config => inScope(path.relative(this.root, config), this.src))) return true;
      const files = await this.diagnosticFileList(rootConfigs[0]);
      if (!files.includes(path.join(this.root, file)) || files.some(input => !path.isAbsolute(input))) return true;
      const inputs = new Set(files.map(input => fs.realpathSync(input)));
      return targets.some(target => inputs.has(target));
    } catch { return true; }
  }
  async diagnosticOverlay(file, revision, git, changed, configs) {
    let changedOthers, added = new Set();
    try {
      const gitPaths = args => git(args).split("\0").filter(Boolean);
      const externalConfig = [...configs].some(absolute => {
        const rel = path.relative(this.root, absolute);
        return rel.startsWith("..") || path.isAbsolute(rel) || rel.split(path.sep).includes("node_modules");
      });
      changedOthers = [...new Set(changed.filter(other => other !== file && /\.[cm]?js$/.test(other) && other.startsWith(`${this.src}/`)))];
      if (changedOthers.length) {
        // Added sources were empty at HEAD. Deleted inputs cannot be overlaid into the current project.
        const atHead = new Set(gitPaths(["ls-tree", "-r", "--name-only", "-z", revision, "--", this.src]));
        changedOthers = changedOthers.filter(other => atHead.has(other) || fs.existsSync(path.join(this.root, other)));
        added = new Set(changedOthers.filter(other => !atHead.has(other)));
      }
      const overlayable = changedOthers.length <= 40 && changedOthers.every(other => fs.existsSync(path.join(this.root, other)));
      if (externalConfig || !overlayable || changed.some(other => other !== file && (
        (/\.ts$/.test(other) && (other.startsWith(`${this.src}/`) || other.startsWith("types/"))) ||
        configs.has(path.resolve(this.root, other))
      ))) return null;
    } catch { return null; }
    const presentAtHead = changedOthers.filter(other => !added.has(other));
    const blobs = presentAtHead.length ? await this.readDiagnosticBlobs(revision, presentAtHead) : new Map();
    return new Map(changedOthers.map(other => {
      if (!added.has(other) && !blobs.has(other)) throw Error(`Missing Git diagnostic baseline for ${other}`);
      return [other, added.has(other) ? "" : blobs.get(other)];
    }));
  }
  readDiagnosticBlobs(revision, files) { return readGitBlobs(this.root, revision, files, this.timeout); }
  // ── Diagnostics an edit introduced: per-file // @ts-check, high-signal codes, minus HEAD's ──
  async diagnose(file, all = false, baselineRevision) {
    const f = this.inRoot(file);
    if (!/\.(c|m)?js$/.test(f)) throw Error(`lsp_diagnostics checks JavaScript (.js/.mjs/.cjs); ${f} is not one`);
    const git = args => execFileSync("git", args, { cwd: this.root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const headRevision = () => git(["rev-parse", "--verify", "HEAD"]).trim();
    let head = null, revision;
    try {
      // Scratch projects can sit inside a different repository's worktree.
      if (fs.realpathSync(git(["rev-parse", "--show-toplevel"]).trim()) === fs.realpathSync(this.root)) {
        revision = baselineRevision ?? headRevision();
        head = git(["show", `${revision}:${f}`]);
      }
    } catch { }
    if (!all && await this.unchangedDiagnosticBaseline(f, head, git) && headRevision() === revision)
      return `0 new since HEAD in ${f} (project inputs unchanged; pre-existing diagnostics were not enumerated; all: true lists them)`;
    let changed = null, configs;
    if (revision) {
      try {
        // Include both ends of a rename so a previously resolved input cannot silently disappear.
        const tracked = git(["diff", "--name-only", "--no-renames", "-z", revision, "--"]);
        const untracked = git(["ls-files", "--others", "--exclude-standard", "-z"]);
        changed = [...new Set([...tracked.split("\0"), ...untracked.split("\0")].filter(Boolean))];
        configs = configFiles(this.root, this.src);
      } catch { changed = null; }
    }
    const externalChange = revision && (!changed || await this.externalDiagnosticChange(f, changed, configs));
    const overlay = head === null || all || externalChange ? null : await this.diagnosticOverlay(f, revision, git, changed, configs);
    // Navigation only watches the indexed roots. A potentially affected
    // diagnostic must start with a fresh worker, including after a later revert.
    if (externalChange && this.proc) this.stopCompiler();
    await this.prepare();
    const diagnosticProc = this.proc, generation = this.generation;
    const ownsCompiler = () => this.proc === diagnosticProc && this.generation === generation;
    const touched = new Set();
    let failed = false;
    this.stubHidden = 0;
    const ambient = fs.existsSync(path.join(this.root, "types")) ? fs.readdirSync(path.join(this.root, "types")).filter(x => x.endsWith(".d.ts")).map(x => fs.readFileSync(path.join(this.root, "types", x), "utf8")).join("\n") : "";
    const change = (file, text) => {
      if (!ownsCompiler()) throw Error("TypeScript worker changed during diagnostics");
      // Even a failed send may have changed the worker. Track before opening.
      touched.add(file);
      const v = this.ensureOpen(file) + 1;
      this.open.set(file, v);
      this.notify("textDocument/didChange", { textDocument: { uri: this.uriOf(file), version: v }, contentChanges: [{ text }] });
    };
    const check = async (text, overrides = null) => {
      const lines = text.split("\n");
      change(f, "// @ts-check\n" + text);
      const r = await this.request("textDocument/diagnostic", { textDocument: { uri: this.uriOf(f) } });
      const ts = (r?.items || []).filter(d => {
        if (d.code < 2000) return true;   // syntax
        if (!DIAG_CODES.has(d.code)) return false;
        const name = /'([\w$]+)'/.exec(d.message)?.[1];
        if ((d.code === 2304 || d.code === 2552) && name && this.windowDecl(name)) return false;   // a window.X / CommonJS-flagged global: invisible to the checker
        if (d.code === 2451 && name && new RegExp(`declare\\s+(const|let|var|function)\\s+${name}\\b`).test(ambient)) return false;   // the .d.ts contract re-declares it
        return true;
      }).map(d => ({ line0: d.range.start.line - 1, col0: d.range.start.character, code: `TS${d.code}`, msg: d.message.split("\n")[0], src: (lines[d.range.start.line - 1] || "").trim() }));
      const kept = await this.withoutStubArity(f, text, ts);
      // APX rows add what the checker cannot see; one the checker already flags at that spot (TS2551) is noise.
      const at = new Set(kept.map(d => `${d.line0}:${d.col0}`));
      return kept.concat(this.memberDiagnostics(text, overrides).filter(d => !at.has(`${d.line0}:${d.col0}`)));
    };
    try {
      const current = fs.readFileSync(path.join(this.root, f), "utf8");
      const now = await check(current);
      const hiddenNow = this.stubHidden;   // the HEAD check below counts its own; report the working tree's
      const fmt = d => `${f}:${d.line0 + 1}:${d.col0 + 1}  ${d.code} ${d.msg}`;
      if (head === null || all) return `${now.length} high-signal diagnostic${now.length === 1 ? "" : "s"} in ${f} (${head === null ? "not tracked at HEAD" : "all"}${this.stubNote(hiddenNow)}; per-file @ts-check)\n${now.map(fmt).join("\n")}`.trim();
      if (overlay === null) {
        const changedConfig = changed?.some(other => configs.has(path.resolve(this.root, other)));
        const reason = externalChange && !changedConfig ? "compiler inputs outside the index could not be matched to HEAD" :
          "configuration, package config or declaration dependencies differ from HEAD";
        return `${now.length} high-signal diagnostics in ${f} (HEAD subtraction skipped: ${reason}${this.stubNote(hiddenNow)}; per-file @ts-check)\n${now.map(fmt).join("\n")}`.trim();
      }
      for (const [other, old] of overlay) change(other, old);
      // An identical document in an unchanged source/config environment has the same diagnostics.
      const before = !overlay.size && current === head ? now : await check(head, new Map([[f, head], ...overlay]));
      const key = d => `${d.code}|${d.msg}|${d.src}`, pool = new Map();
      for (const d of before) pool.set(key(d), (pool.get(key(d)) || 0) + 1);
      const fresh = now.filter(d => { const n = pool.get(key(d)) || 0; if (n) { pool.set(key(d), n - 1); return false; } return true; });
      const others = overlay.size ? `; baseline with ${overlay.size} other edited file${overlay.size === 1 ? "" : "s"} at HEAD (${[...overlay.keys()].slice(0, 4).join(", ")}${overlay.size > 4 ? ", …" : ""})` : "";
      return `${fresh.length} new since HEAD in ${f} (${now.length - fresh.length} pre-existing hidden${others}${this.stubNote(hiddenNow)}; all: true lists them; per-file @ts-check, codes ${[...DIAG_CODES].join("/")} + syntax + missing module/instance members)\n${fresh.map(fmt).join("\n")}`.trim();
    } catch (error) { failed = true; throw error; }
    finally {
      // Closing the overlays reverts TypeScript to disk, including files
      // edited or deleted while diagnostics ran. Never touch a replacement.
      let cleanupError;
      for (const file of touched) {
        if (!ownsCompiler()) break;
        try { this.notify("textDocument/didClose", { textDocument: { uri: this.uriOf(file) } }); }
        catch (error) { cleanupError ??= error; }
        finally { this.open.delete(file); this.syms.delete(file); }
      }
      if ((cleanupError || externalChange) && ownsCompiler()) {
        try { this.stopCompiler(); } catch { /* preserve the original failure */ }
      }
      if (cleanupError && !failed) throw cleanupError;
    }
  }
  // B5 (2026-11-20): 22 of game.js's 26 diagnostics were TS2554 "Expected 0 arguments" against a placeholder the
  // checker typed first (`reportLap: () => {}`, a session-stub.js `create() {}`), never the module that replaces it.
  // A row whose callee resolves to such a zero-parameter stub is hidden and counted. `text` is the file WITHOUT the
  // `// @ts-check` line, which the open document has, so tsc positions are one line lower.
  async withoutStubArity(f, text, rows) {
    const arity = rows.filter(d => d.code === "TS2554" && /^Expected 0 arguments/.test(d.msg));
    if (!arity.length) return rows;
    let ast;
    try { ast = parse(text, { ecmaVersion: "latest", sourceType: "script", loc: true }); } catch { return rows; }
    const calls = [];
    visit(ast, n => { if (n.type === "CallExpression" || n.type === "NewExpression") calls.push(n); });
    const inside = (n, d) => (n.loc.start.line - 1 < d.line0 || (n.loc.start.line - 1 === d.line0 && n.loc.start.column <= d.col0)) &&
      (n.loc.end.line - 1 > d.line0 || (n.loc.end.line - 1 === d.line0 && n.loc.end.column >= d.col0));
    // A placeholder: no parameters and a trivial body (empty, or a literal). `function qualiNext() { return quali(); }`
    // is real code, and an argument passed to it is a finding, not noise.
    const LIT = String.raw`(?:false|true|null|undefined|0|""|''|\[\]|\{\s*\})`;
    const STUB = new RegExp(String.raw`^\s*(?:async\s+)?[\w$]+\s*(?::\s*(?:async\s*)?(?:\(\s*\)\s*=>\s*(?:\{\s*(?:return\s+${LIT}\s*;?\s*)?\}|${LIT})|function\s*\(\s*\)\s*\{\s*(?:return\s+${LIT}\s*;?\s*)?\})|\(\s*\)\s*\{\s*(?:return\s+${LIT}\s*;?\s*)?\})\s*(?:[,;}]|$)`);
    const hide = new Set();
    for (const d of arity) {
      // The innermost call whose arguments hold the reported position names the callee.
      const call = calls.filter(c => c.arguments.some(a => inside(a, d))).sort((x, y) => (y.loc.start.line - x.loc.start.line) || (y.loc.start.column - x.loc.start.column))[0];
      const callee = call && (call.callee.type === "MemberExpression" && !call.callee.computed ? call.callee.property : call.callee.type === "Identifier" ? call.callee : null);
      if (!callee) continue;
      let defs;
      try { defs = await this.rawRequest("textDocument/definition", { textDocument: { uri: this.uriOf(f) }, position: { line: callee.loc.start.line, character: callee.loc.start.column } }); } catch { continue; }
      const stub = (Array.isArray(defs) ? defs : defs ? [defs] : []).some(loc => {
        const uri = loc.targetUri || loc.uri, r = loc.targetSelectionRange || loc.range;
        let rel, lineText;
        try { rel = this.rel(uri); } catch { return false; }
        if (rel === f) lineText = text.split("\n")[r.start.line - 1];
        else try { lineText = this.textOf(rel).lines[r.start.line]; } catch { return false; }
        if (lineText == null) return false;
        const at = lineText.slice(r.start.character);
        // A *stub*.js file (js/race/session-stub.js) is a placeholder by design: any zero-parameter member there is one.
        return STUB.test(at) || (/(?:^|\/)[\w.-]*stub[\w.-]*\.js$/.test(rel) && /^\s*(?:async\s+)?[\w$]+\s*(?::\s*(?:async\s*)?(?:function\s*)?\(\s*\)|\(\s*\))/.test(at));
      });
      if (stub) hide.add(d);
    }
    this.stubHidden = (this.stubHidden || 0) + hide.size;
    return rows.filter(d => !hide.has(d));
  }
  lineComments(file, line0, max = 12) {
    let lines;
    try { lines = this.textOf(file).lines; } catch { return ""; }
    const out = [];
    for (let i = line0 - 1; i >= 0 && out.length < max && /^\s*\/\/(?!\s*(?:eslint|@ts-|#region|#endregion))/.test(lines[i]); i--) out.unshift(lines[i].trim().replace(/^\/\/\s?/, ""));
    const trailing = /\/\/\s?(.+)$/.exec((lines[line0] || "").replace(/(["'`])(?:\\.|(?!\1).)*\1/g, ""))?.[1];
    if (trailing) out.push(trailing.trim());
    return out.join("\n").trim();
  }
  stubNote(n) { return n ? `; ${n} TS2554 against a zero-parameter stub hidden` : ""; }
  // Counted from the END of a call, so a slow first query (project load) is never cut off.
  armIdle() {
    clearTimeout(this.idle);
    if (this.idleMs > 0 && this.proc) { this.idle = setTimeout(() => this.stopCompiler(), this.idleMs); this.idle.unref(); }
  }
  // The configured project (jsconfig: src/ and types/). A tools/ or tests/ file opens into an INFERRED project whose
  // answers depend on which other files this process opened first (#6491): never let one leak into an answer.
  inProject(file) { return this.mtimes.has(file); }
  stray(uri) {
    if (!uri?.startsWith("file:")) return false;
    const f = path.relative(this.root, fileURLToPath(uri));
    return !f.startsWith("..") && !path.isAbsolute(f) && !f.split(path.sep).includes("node_modules") && sourceLanguage(f) && !this.inProject(f.split(path.sep).join("/"));
  }
  /** #6491: a position query in a file outside the configured project: rows from other files are dropped (they came
   *  from whatever this tsc process had open) and the answer says so, with the files `git grep -lw` finds instead. */
  partialNote(file, line0, col0, scope) {
    const name = /^[\w$]+/.exec((this.textLines(file)[line0] || "").slice(col0))?.[0];
    let hits = [];
    if (name) try {
      hits = execFileSync("git", ["grep", "-l", "-w", "-I", "-e", name, "--", "*.js", "*.mjs", "*.cjs", "*.ts", "*.html"],
        { cwd: this.root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).split("\n").filter(f => f && f !== file && inScope(f, scope));
    } catch (error) { if (error.status !== 1) hits = null; }
    let note = `PARTIAL: ${file} is outside jsconfig (${this.src}/ only); importers are not indexed, only its own file is answered`;
    if (!name) return note;
    note += `; git grep -lw ${name}: `;
    if (!hits) return `${note}search unavailable`;
    if (!hits.length) return `${note}no other file${scope ? " in scope" : ""}`;
    return `${note}${hits.length} other file${hits.length === 1 ? "" : "s"}: ${hits.slice(0, 8).join(", ")}${hits.length > 8 ? ", …" : ""} (verify each)`;
  }
  async symbols(query) {
    const res = ((await this.request("workspace/symbol", { query })) || []).filter(s => !this.stray(s.location?.uri));
    const exact = s => (s.name === query ? 0 : s.name.toLowerCase() === query.toLowerCase() ? 1 : 2);
    return res.sort((a, b) => exact(a) - exact(b) || (a.containerName ? 1 : 0) - (b.containerName ? 1 : 0));
  }
  // Each symbol resolves to CANDIDATE query positions, tried in order until the
  // checker answers: `Name` → its exact-name declarations (top-level first);
  // `Head.member` → its first unshadowed uses in js/ (including optional and quoted access),
  // then a member symbol in Head's file; file+line → that position alone.
  async candidates({ symbol, file, line, column }) {
    if (file) {
      const f = this.inRoot(file), { text, lines } = this.textOf(f);
      // An out-of-range position must fail, never answer for another name
      // (an overlong column used to overflow into a later line).
      const count = lines.length - (lines.length > 1 && text.endsWith("\n") ? 1 : 0);
      if (line > count) throw Error(`${f} has ${count} line${count === 1 ? "" : "s"}; line ${line} is out of range`);
      const len = lines[line - 1].replace(/\r$/, "").length;
      if ((column || 1) > len + 1) throw Error(`line ${line} of ${f} has ${len} character${len === 1 ? "" : "s"}; column ${column} is past its end`);
      // Snap to the identifier's first character: a column inside a name (or one past its end) asks about that
      // name. Without it the zero notes cut the name from the column ("ineCells") and lost the text-match warning.
      const ln = lines[line - 1], word = (ch) => /[\w$]/.test(ch || "");
      let col0 = Math.max(0, (column || 1) - 1);
      // No column: ask about the NAME the line declares (`function countCredit(`, `const x =`, `key: v`, a method),
      // else its first identifier. Column 1 used to sit on the indent or `function` and answer "0 uses" silently.
      if (column == null) {
        let best = null;
        const take = n => { if (n?.type === "Identifier" && n.loc.start.line === line && (!best || n.range[0] < best.range[0])) best = n; };
        visit(this.astOf(f), n => {
          if (n.loc?.start.line > line || n.loc?.end.line < line) return;
          if (["FunctionDeclaration", "FunctionExpression", "ClassDeclaration"].includes(n.type)) take(n.id);
          else if (n.type === "VariableDeclarator") take(n.id);
          else if ((n.type === "Property" || n.type === "MethodDefinition") && !n.computed) take(n.key);
          else if (n.type === "AssignmentExpression") take(n.left.type === "MemberExpression" ? n.left.property : n.left);
        });
        const first = /(?<![\w$])(?!(?:function|const|let|var|async|return|class|export|static|get|set|new|await|typeof|if|else|for|while)\b)[A-Za-z_$][\w$]*/.exec(ln);
        if (best) col0 = best.loc.start.column; else if (first) col0 = first.index;
      }
      if (!word(ln[col0]) && word(ln[col0 - 1])) col0--;
      while (col0 > 0 && word(ln[col0]) && word(ln[col0 - 1])) col0--;
      return { cands: [{ file: f, line0: line - 1, col0 }], parts: [] };
    }
    if (!symbol) throw Error("pass symbol (Name or Head.member) or file+line[+column]");
    const parts = symbol.split("."), name = parts.at(-1), cands = [];
    const at = s => ({ file: this.rel(s.location.uri), line0: s.location.range.start.line, col0: s.location.range.start.character });
    if (parts.length === 1) {
      const matches = await this.symbols(name);
      const hits = matches.filter(s => s.name === name);
      if (!hits.length) {
        const amb = this.ambientDecl(name);
        if (amb) return { cands: [amb], parts, top: [amb] };
        const near = matches.filter(s => s.name.toLowerCase() === name.toLowerCase() && !s.containerName && [5, 12, 13, 14].includes(s.kind)).slice(0, 3);
        throw Error(`symbol not found: ${name}${near.length ? `; did you mean ${near.map(s => `${s.name} (${this.rel(s.location.uri)}:${s.location.range.start.line + 1})`).join(", ")}?` : ` (try lsp_symbols for a prefix)${this.didYouMean(name, this.globalNames()) || this.elsewhere(name)}`}`);
      }
      // tsgo lists `window.X = X` (a self re-export of the script declaration) as a second top-level symbol: one
      // module read as "2 separate top-level declarations" and its outline came back empty (ApexGpuCapture).
      const selfAlias = s => new RegExp(`(?:window|self|globalThis)\\.${name.replace(/[$]/g, "\\$")}\\s*=\\s*${name.replace(/[$]/g, "\\$")}\\s*(?:[;,)]|$)`)
        .test(this.textLines(this.rel(s.location.uri))[s.location.range.start.line] || "");
      let top = hits.filter(s => !s.containerName);
      if (top.length > 1 && top.some(s => !selfAlias(s))) top = top.filter(s => !selfAlias(s));
      return { cands: hits.map(at), parts, top: (top.length ? top : hits).map(at) };
    }
    if (parts.length === 2 && this.facadeOf(parts[0])) return { cands, parts, uses: 0 };
    const heads = (await this.symbols(parts[0])).filter(s => s.name === parts[0] && !s.containerName);
    const head = heads[0];
    let hasGlobal;
    const knownGlobal = () => hasGlobal ??= heads.some(s => {
      const { file, line0, col0 } = at(s);
      if (!this.inProject(file)) return false;
      const binding = this.lexicalRefs(file).get(this.textOf(file).starts[line0] + col0);
      return binding?.scope.type === "global";
    }) || Boolean(this.windowDecl(parts[0]));
    const re = qualifiedPattern(parts, true);
    for (const f of [...this.mtimes.keys()].filter(f => !f.endsWith(".ts")).sort()) {
      const { text } = this.textOf(f);
      if (!text.includes(parts[0]) || !text.includes(name)) continue;
      let lastLine = -1;
      for (const match of text.matchAll(re)) {
        if (!startsQualifiedReceiver(text, match.index)) continue;
        const receiver = this.posOf(f, match.index);
        if (this.nonCode(f, receiver.line0, receiver.col0)) continue;
        const refs = this.lexicalRefs(f), binding = refs.get(match.index);
        if (refs.size && !refs.has(match.index)) continue; // A nested property cannot be the receiver binding.
        // A local instance like pits.update remains queryable when no classic global owns the receiver name.
        if (binding && (match.groups.host || (binding.scope.type !== "global" && knownGlobal()))) continue;
        const { line0, col0 } = this.posOf(f, qualifiedMemberIndex(match));
        if (line0 === lastLine) continue;
        cands.push({ file: f, line0, col0 });
        lastLine = line0;
        if (cands.length >= CANDIDATES) break;
      }
      if (cands.length >= CANDIDATES) break;
    }
    const uses = cands.length;
    if (head && parts.length === 2) for (const declaration of this.moduleDeclarations(this.rel(head.location.uri), parts[0])) {
      const file = this.rel(head.location.uri);
      const targets = this.memberProperties(file, declaration, name).map(p => this.propertyTarget(file, p));
      // Preserve the explicitly qualified internal-helper fallback, but never
      // borrow a same-named declaration from another IIFE in this file.
      if (!targets.length) for (const statement of iife(declaration.init)?.body?.body || []) {
        if (statement.type === "FunctionDeclaration" && statement.id?.name === name) targets.push(statement.id);
        if (statement.type === "VariableDeclaration") for (const v of statement.declarations) if (v.id.name === name) targets.push(v.id);
      }
      for (const target of targets) {
        cands.push({ file: this.rel(head.location.uri), line0: target.loc.start.line - 1, col0: target.loc.start.column,
          note: `no direct ${symbol} use in ${this.src}/; module-file fallback for ${name}; export and caller coverage unverified` });
      }
    }
    return { cands, parts, uses, head: head && at(head) };
  }
  async at(args, method, extra = {}, prepare = () => this.prepare()) {
    await prepare();
    const c = await this.candidates(args);
    if (args.file && ["textDocument/definition", "textDocument/hover"].includes(method)) {
      const query = c.cands[0], targets = this.commonJsTargets(query);
      if (targets.length) {
        const note = targets.length === 1 ? "CommonJS export assignment" : "CommonJS export assignments; runtime order can vary";
        if (method === "textDocument/definition") return { ...c, p: query, result: targets, note };
        const target = targets.length === 1 ? targets[0].range.start : { line: query.line0, character: query.col0 };
        this.ensureOpen(query.file);
        const textDocument = { uri: this.uriOf(query.file) };
        const hover = await this.request(method, { textDocument, position: target, ...extra });
        return { ...c, p: { file: query.file, line0: target.line, col0: target.character }, result: hover, note };
      }
    }
    if (c.parts.length === 2 && this.facadeOf(c.parts[0])) return { ...c, ...(await this.facade(c.parts, method, extra)) };
    if (c.parts.length > 1) {
      const owner = c.parts.slice(0, -1).join(".");
      if (this.windowDecl(owner) || this.repeatedIifeDecl(owner)) return { ...c, ...await this.textFallback(c.parts, method, c.head, extra) };
    }
    const g = c.parts.length === 1 && method === "textDocument/references" && this.windowDecl(c.parts[0]);
    if (g) {
      const p = c.top[0], def = { uri: this.uriOf(p.file), range: { start: { line: p.line0, character: p.col0 } } };
      return { ...c, p, result: await this.textRefs(c.parts, def, extra.context?.includeDeclaration !== false), note: g.kind === "cjs" ? `text match: ${g.file} ends in module.exports, so the checker scopes ${c.parts[0]} to that file` : `text match: window.${c.parts[0]} is untyped for the checker` };
    }
    let first = null;
    for (const p of c.cands) {
      this.ensureOpen(p.file);
      const result = await this.request(method, { textDocument: { uri: this.uriOf(p.file) }, position: { line: p.line0, character: p.col0 }, ...extra });
      first ??= { p, result };
      if (answered(result)) return { ...c, p, result, note: p.note };
    }
    // A position on `Head.member` the checker cannot type (`G` is an untyped `create(G)` parameter in most
    // modules; a window global is `any`): answer as the qualified name, the way a symbol query would.
    if (args.file && first && !answered(first.result) && !args._qualified) {
      const ln = this.textLines(first.p.file)[first.p.line0] || "", before = ln.slice(0, first.p.col0);
      let m = /(?<![\w$.])([A-Za-z_$][\w$]*)\s*\??\.\s*$/.exec(before), member = /^[\w$]+/.exec(ln.slice(first.p.col0))?.[0];
      // `const { IDLE_RPM, MAX_RPM: max } = PhysicsConsts` (or `= window.PhysicsConsts`): the key is Head.member.
      if (!m && member) {
        visitParents(this.astOf(first.p.file), (n, parents) => {
          if (m || n.type !== "Identifier" || n.loc.start.line - 1 !== first.p.line0 || n.loc.start.column !== first.p.col0) return;
          const prop = parents.at(-1), pattern = parents.at(-2), decl = parents.at(-3);
          if (prop?.type !== "Property" || pattern?.type !== "ObjectPattern" || decl?.type !== "VariableDeclarator" || decl.id !== pattern) return;
          const key = !prop.computed && (prop.key.name ?? prop.key.value), head = objectName(decl.init)?.replace(/^(?:window|self|globalThis)\./, "");
          if (key && head && /^[A-Za-z_$][\w$]*$/.test(head)) { m = [null, head]; member = String(key); }
        });
      }
      let qualifiedHead = m && (this.facadeOf(m[1]) || /^[A-Z]/.test(m[1])) ? m[1] : null;
      if (!qualifiedHead && member && /[.'"]\s*$/.test(before)) qualifiedHead = this.untypedReceiverAt(first.p);
      if (qualifiedHead && member) {
        try {
          const q = await this.at({ symbol: `${qualifiedHead}.${member}`, _qualified: true }, method, extra, prepare);
          if (answered(q.result)) return { ...q, note: [`answered as ${qualifiedHead}.${member} (the checker cannot type ${qualifiedHead} at ${first.p.file}:${first.p.line0 + 1})`, q.note].filter(Boolean).join("; ") };
        } catch { /* keep the honest empty answer below */ }
      }
    }
    if (c.parts.length === 2 && this.facadeOf(c.parts[0])) return { ...c, ...(await this.facade(c.parts, method, extra)) };
    if (c.parts.length > 1 && first?.p.note && !(this.windowDecl(c.parts.slice(0, -1).join(".")) || this.repeatedIifeDecl(c.parts.slice(0, -1).join(".")))) return { ...c, ...first, note: first.p.note };
    if (c.parts.length > 1) return { ...c, ...await this.textFallback(c.parts, method, c.head, extra) };
    if (c.parts.length === 1 && method === "textDocument/definition") {
      const p = c.top[0];
      return { ...c, p, result: c.top.map(l => ({ uri: this.uriOf(l.file), range: { start: { line: l.line0, character: l.col0 } } })) };
    }
    return { ...c, ...(first || { p: null, result: null }) };
  }
  // `window.Head = {…}` globals (15 modules) are invisible to the checker, which
  // types `Head` as any; answer those from the text, labelled as such.
  // A global the checker cannot see: `window.H = …`, or a top-level `const H` in a file the
  // checker takes for a CommonJS module (it ends `module.exports = H`: ghost.js, ghost-share.js…).
  // `interface X` / `type X` / `declare const X` in types/*.d.ts — the contract files tsgo's symbol search skips.
  ambientDecl(name) {
    const dir = path.join(this.root, "types");
    if (!fs.existsSync(dir)) return null;
    const re = new RegExp(`^\\s*(?:export\\s+)?(?:declare\\s+)?(?:interface|type|class|enum|const|let|var|function)\\s+(${name.replace(/[$]/g, "\\$")})\\b`, "m");
    for (const x of fs.readdirSync(dir).filter(x => x.endsWith(".d.ts")).sort()) {
      const f = `types/${x}`, m = re.exec(this.textOf(f).text);
      if (m) { const { line0, col0 } = this.posOf(f, m.index + m[0].lastIndexOf(name)); return { file: f, line0, col0 }; }
    }
    return null;
  }
  // `let x = null` (or a function returning it) hovers as `null`: with noImplicitAny off the checker keeps the
  // initialiser's literal type. Say what the variable is assigned instead (#7071, #6501 row 18).
  nullAssignments(file, line0, col0) {
    const ast = this.astOf(file), fnTypes = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);
    if (!ast) return "";
    const at = n => n?.loc && n.loc.start.line - 1 === line0 && n.loc.start.column === col0;
    const summary = e => e.type === "ObjectExpression" ? `{ ${e.properties.map(pr => pr.key?.name ?? pr.key?.value ?? "…").join(", ")} }`
      : e.type === "ArrayExpression" ? "array" : e.type === "Literal" ? (e.value === null ? "null" : typeof e.value) : this.textOf(file).text.slice(e.range[0], Math.min(e.range[1], e.range[0] + 48));
    const assigned = (scope, name, afterRange) => {
      const seen = new Set();
      visit(scope, n => { if (n.type === "AssignmentExpression" && n.operator === "=" && n.left.type === "Identifier" && n.left.name === name && n.range[0] >= afterRange) seen.add(summary(n.right)); });
      seen.delete("null");
      return [...seen].slice(0, 4);
    };
    let out = "";
    visitParents(ast, (n, parents) => {
      if (out) return;
      if (n.type === "VariableDeclarator" && at(n.id) && n.init?.type === "Literal" && n.init.value === null) {
        const scope = [...parents].reverse().find(x => fnTypes.has(x.type)) || ast, a = assigned(scope, n.id.name, n.range[1]);
        if (a.length) out = `${n.id.name} is initialised to null and later assigned: ${a.join(" | ")}`;
      } else if (n.type === "FunctionDeclaration" && at(n.id)) {
        const names = new Set();
        visit(n.body, r => { if (r.type === "ReturnStatement" && r.argument?.type === "Identifier") names.add(r.argument.name); });
        const parts = [];
        visit(n.body, d => { if (d.type === "VariableDeclarator" && d.id.type === "Identifier" && names.has(d.id.name) && d.init?.type === "Literal" && d.init.value === null) { const a = assigned(n.body, d.id.name, d.range[1]); if (a.length) parts.push(`${d.id.name} (null) later assigned: ${a.join(" | ")}`); } });
        out = parts.join("; ");
      }
    });
    return out;
  }
  windowDecl(h, all = false) {
    const esc = h.replace(/[$.]/g, "\\$&"), declarations = [];
    const win = new RegExp(`(?:^|[;{}(])\\s*(?:window|self|globalThis)\\.${esc}\\s*=(?!=)(?!\\s*${esc}\\s*(?:[;,)]|$))`, "gm"), cjs = new RegExp(`^(?:const|let|var|function|class)\\s+${esc}\\b`, "gm");
    for (const f of [...this.mtimes.keys()].filter(f => !f.endsWith(".ts")).sort()) {
      const { text } = this.textOf(f);
      if (!text.includes(h)) continue;
      for (const [re, kind] of [[win, "window"], ...(text.includes("module.exports") ? [[cjs, "cjs"]] : [])]) {
        re.lastIndex = 0;
        for (const m of text.matchAll(re)) {
          const globalHead = kind === "window" ? /window|self|globalThis/.exec(m[0]) : null;
          const pos = this.posOf(f, m.index + (globalHead ? globalHead.index : 0));
          if (this.nonCode(f, pos.line0, pos.col0)) continue;
          if (kind === "window") {
            let globalWindow = false;
            visit(this.astOf(f), n => { if (n.type === "Identifier" && n.name === globalHead[0] && n.loc.start.line - 1 === pos.line0 && n.loc.start.column === pos.col0) globalWindow = this.isGlobalHead(f, n, globalHead[0]); });
            if (!globalWindow) continue;
          }
          const d = { file: f, ...pos, kind };
          if (!all) return d;
          declarations.push(d);
        }
      }
    }
    return all ? declarations : null;
  }
  // Lazy bundles replace a title stub with a real implementation by evaluating
  // another top-level `var H = (function () { return { ... }; })()` script.
  // A top-level object stub may precede the IIFE. Require at least one IIFE;
  // locally scoped variables and unrelated object-only declarations stay separate.
  repeatedIifeDecl(h, all = false) {
    const declarations = [];
    for (const f of [...this.mtimes.keys()].filter(f => !f.endsWith(".ts")).sort()) {
      const t = this.textOf(f);
      t.repeatedIifes ??= new Map();
      if (!t.repeatedIifes.has(h)) {
        const found = [];
        // This only rejects impossible files. Exact shape/top-level validation
        // stays in the AST, so comments, newlines and multi-declarators work.
        if (/\bvar\b/.test(t.text) && new RegExp(`(^|[^\\w$])${h.replace(/[$]/g, "\\$")}([^\\w$]|$)`).test(t.text)) {
          for (const statement of this.astOf(f)?.body || []) {
            if (statement.type !== "VariableDeclaration" || statement.kind !== "var") continue;
            for (const n of statement.declarations) {
              if (n.id.type !== "Identifier" || n.id.name !== h || !iife(n.init) && n.init?.type !== "ObjectExpression") continue;
              found.push({ file: f, line0: statement.loc.start.line - 1, col0: statement.loc.start.column,
                idLine0: n.id.loc.start.line - 1, idCol0: n.id.loc.start.column, iife: !!iife(n.init), kind: "script" });
            }
          }
        }
        t.repeatedIifes.set(h, found);
      }
      declarations.push(...t.repeatedIifes.get(h));
    }
    if (declarations.length < 2 || !declarations.some(d => d.iife)) return all ? [] : null;
    return all ? declarations : declarations[0];
  }
  // Did-you-mean pools, from the js/ text the server already caches.
  memberNamesOf(h) {
    const re = new RegExp(`(?<![\\w$.])${h.replace(/[.$]/g, "\\$&")}\\.([A-Za-z_$][\\w$]*)`, "g"), out = new Set();
    for (const f of this.mtimes.keys()) for (const m of this.textOf(f).text.matchAll(re)) out.add(m[1]);
    return out;
  }
  globalNames() {
    const out = new Set();
    for (const f of this.mtimes.keys()) for (const m of this.textOf(f).text.matchAll(/^\s*(?:(?:const|let|var|(?:async\s+)?function\*?|class)\s+([A-Za-z_$][\w$]*)|(?:window|globalThis)\.([A-Za-z_$][\w$]*)\s*=)/gm)) out.add(m[1] || m[2]);
    return out;
  }
  // A name the js/ project never declares may live in tools/ or tests/, outside what the checker loads.
  elsewhere(name) {
    try {
      const hits = execFileSync("git", ["grep", "-l", "-w", "-I", "-e", name, "--", "*.js", "*.mjs", "*.cjs", "*.html", `:!${this.src}/`], { cwd: this.root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).split("\n").filter(Boolean);
      return hits.length ? `; ${name} appears outside ${this.src}/ in ${hits.slice(0, 3).join(", ")}${hits.length > 3 ? `, +${hits.length - 3}` : ""} (apex-lsp covers ${this.src}/ only: grep those)` : "";
    } catch { return ""; }
  }
  didYouMean(name, pool) {
    const near = nearNames(name, pool);
    return near.length ? `; did you mean ${near.join(" / ")}?` : "";
  }
  untypedReceiverAt({ file, line0, col0 }) {
    let head = null;
    visit(this.astOf(file), n => {
      if (n.type !== "MemberExpression" || n.property.loc.start.line - 1 !== line0) return;
      const quote = quotedKeyOffset(n.property);
      if ((n.computed && !quote) || n.property.loc.start.column + quote !== col0) return;
      const name = objectName(n.object).replace(/^window\./, "");
      if ((n.object.type === "Identifier" && this.facadeOf(name)) ||
        (this.isGlobalHead(file, n.object, name) && this.windowDecl(name)?.kind === "window")) head = name;
    });
    return head;
  }
  factorySlotWritten(file, binding, member) {
    for (const f of binding.scope.type === "global" ? this.mtimes.keys() : [file]) {
      if (f.endsWith(".ts") || !this.textOf(f).text.includes(binding.name)) continue;
      const refs = this.lexicalRefs(f);
      let written = false;
      visit(this.astOf(f), n => {
        const target = n.type === "AssignmentExpression" ? n.left :
          n.type === "UpdateExpression" || n.type === "UnaryExpression" && n.operator === "delete" ? n.argument : null;
        if (written || target?.type !== "MemberExpression" || target.object.type !== "Identifier" || target.object.name !== binding.name) return;
        const receiver = refs.get(target.object.range[0]);
        if (receiver !== binding && (f === file || receiver !== null)) return;
        const key = target.computed ? target.property.value : target.property.name;
        written = key === undefined || String(key) === member;
      });
      if (written) return true;
    }
    return false;
  }
  // Follow a window assignment's Factory.create() through a unique lexical or
  // script-global object and its own exported callable, never a similarly named method.
  windowFactoryMembers(file, init) {
    const callee = init?.callee;
    if (init?.type !== "CallExpression" || init.optional || callee.type !== "MemberExpression" ||
      callee.computed || callee.optional || callee.object.type !== "Identifier") return null;
    const receiver = callee.object, member = callee.property.name;
    let binding = this.lexicalRefs(file).get(receiver.range[0]);
    if (binding === null || binding?.scope.type === "global") {
      const sources = [];
      for (const f of this.mtimes.keys()) {
        if (f.endsWith(".ts") || !this.textOf(f).text.includes(receiver.name)) continue;
        const global = [...this.lexicalRefs(f).values()].find(v => v?.name === receiver.name && v.scope.type === "global");
        if (global) sources.push({ file: f, binding: global });
      }
      if (sources.length !== 1) return null;
      ({ file, binding } = sources[0]);
    }
    const decl = binding?.defs?.length === 1 ? binding.defs[0] : null;
    if (decl?.type !== "Variable" || decl.parent?.kind !== "const" || decl.node.id.type !== "Identifier" ||
      this.factorySlotWritten(file, binding, member)) return null;
    const exported = this.objectMembers(file, decl.node.init);
    if (exported.uncertain) return null;
    const slots = exported.nodes.filter(p => String(p.key.name ?? p.key.value) === member);
    if (slots.length !== 1 || slots[0].kind !== "init") return null;
    let fn = slots[0].value;
    if (fn.type === "Identifier") {
      const target = this.lexicalRefs(file).get(fn.range[0]);
      if (target?.defs?.length !== 1 || target.references.some(r => r.isWrite() && !r.init)) return null;
      const node = target.defs[0].node;
      fn = node.type === "VariableDeclarator" ? node.init : node;
    }
    const callable = n => ["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"].includes(n?.type);
    if (!callable(fn) || fn.async || fn.generator) return null;
    let values, fallsThrough = false;
    if (fn.body.type === "BlockStatement") {
      values = [];
      visitParents(fn.body, (n, parents) => {
        if (n.type === "ReturnStatement" && !parents.some(callable)) values.push(n.argument);
      });
      fallsThrough = !["ReturnStatement", "ThrowStatement"].includes(fn.body.body.at(-1)?.type);
    } else values = [fn.body];
    const shapes = values.map(value => this.objectMembers(file, value));
    return { file, anchor: `${objectName(callee)} at ${file}:${fn.loc.start.line}`,
      nodes: [...new Set(shapes.flatMap(shape => shape.nodes))],
      uncertain: fallsThrough || !values.length || shapes.some(shape => shape.uncertain) };
  }
  async textFallback(parts, method, head, extra = {}) {
    const [h, member] = [parts.slice(0, -1).join("."), parts.at(-1)];
    const d = this.windowDecl(h) || this.repeatedIifeDecl(h);
    if (!d && head) {
      const inst = await this.createMember(head.file, h, member, method, extra);
      if (inst) return inst;
      // A lowercase head is usually a LOCAL (`pits`, `track`) declared in many files: the symbol search's first
      // hit is not the one the caller means. Say so, and point at the position form that names the right one.
      const local = /^[a-z_]/.test(h) && !this.windowDecl(h);
      const used = [...this.mtimes.keys()].some(f => this.textOf(f).text.includes(`${h}.${member}`));
      throw Error(`${h} (${head.file}:${head.line0 + 1}) has no member ${member} the checker can see; ${local ? `${h} looks like a local, and the symbol search picked the first file declaring one; ${used ? "" : `no ${h}.${member} text in ${this.src}/; `}ask by position instead (lsp_definition file+line of a ${h}.${member} use, or of ${member}'s declaration), or ` : ""}try lsp_hover ${h} or lsp_symbols ${member}${this.didYouMean(member, this.memberNamesOf(h)).replace(/did you mean /, `did you mean ${h}.`).replace(/ \/ /g, ` / ${h}.`)}`);
    }
    if (!d) throw Error(`symbol not found: ${h} is not a global the checker or a window.${h} assignment declares${this.didYouMean(h, this.globalNames()) || this.elsewhere(h)}`);
    // Read the actual assignment/initializer and its exported object. A later
    // object or an internal helper is never evidence of a member on this owner.
    const defs = [], unresolved = new Set(), factories = new Set();
    let populatedOwners = 0;
    const owners = d.kind === "window" ? this.windowDecl(h, true).filter(x => x.kind === "window")
      : d.kind === "script" ? this.repeatedIifeDecl(h, true) : [d];
    for (const owner of owners) {
      const candidates = [];
      visit(this.astOf(owner.file), n => {
        if (n.loc.start.line - 1 !== owner.line0 || n.loc.start.column !== owner.col0) return;
        if (owner.kind === "window" && n.type === "AssignmentExpression" && [`window.${h}`, `self.${h}`, `globalThis.${h}`].includes(objectName(n.left))) candidates.push(n.right);
        if (["cjs", "script"].includes(owner.kind) && n.type === "VariableDeclaration") for (const v of n.declarations) {
          if (objectName(v.id) !== h) continue;
          if (owner.kind === "script" && (v.id.loc.start.line - 1 !== owner.idLine0 || v.id.loc.start.column !== owner.idCol0)) continue;
          candidates.push(v.init);
        }
      });
      for (const init of candidates) {
        // A boot-time null placeholder contributes no API members.
        if (owner.kind === "window" && init?.type === "Literal" && init.value === null) continue;
        populatedOwners++;
        const factory = owner.kind === "window" ? this.windowFactoryMembers(owner.file, init) : null;
        const { nodes, uncertain, file = owner.file } = factory || this.objectMembers(owner.file, init);
        if (factory) factories.add(factory.anchor);
        if (uncertain) {
          const call = init?.type === "CallExpression" ? objectName(init.callee) : "";
          unresolved.add(`${owner.file}:${owner.line0 + 1}${call ? ` (${call}())` : ""}`);
        }
        for (const prop of nodes) {
          if (String(prop.key.name ?? prop.key.value) !== member) continue;
          const at = this.propertyTarget(file, prop), uri = this.uriOf(file);
          const start = { line: at.loc.start.line - 1, character: at.loc.start.column };
          if (!defs.some(d => d.uri === uri && d.range.start.line === start.line && d.range.start.character === start.character))
            defs.push({ uri, range: { start } });
        }
      }
    }
    const assigned = new RegExp(`(?:^|[;{}])\\s*(?:(?:window|self|globalThis)\\.)?${h.replace(/[$.]/g, "\\$&")}\\.(${member.replace(/[$]/g, "\\$")})\\s*=(?!=)`, "gm");
    for (const f of [...this.mtimes.keys()].filter(f => !f.endsWith(".ts")).sort()) {
      const { text } = this.textOf(f);
      if (!text.includes(`${h}.${member}`)) continue;
      for (const m of text.matchAll(assigned)) {
        const pos = this.posOf(f, m.index + m[0].lastIndexOf(member, m[0].lastIndexOf("=")));
        if (this.nonCode(f, pos.line0, pos.col0)) continue;
        if (!defs.some(x => x.uri === this.uriOf(f) && x.range.start.line === pos.line0 && x.range.start.character === pos.col0))
          defs.push({ uri: this.uriOf(f), range: { start: { line: pos.line0, character: pos.col0 } } });
      }
    }
    if (!defs.length) {
      const owner = `${d.kind === "window" ? `window.${h}` : h} (${d.file}:${d.line0 + 1})`;
      if (unresolved.size) throw Error(`${owner}: cannot verify member ${member}; unresolved values at ${[...unresolved].slice(0, 6).join(", ")}`);
      throw Error(`${owner} has no member ${member}${factories.size ? " in its statically resolved factory returns" : ""}`);
    }
    // B2 (2026-11-20): a placeholder global (js/race/session-stub.js `var PitLane = { zoneOf: () => null }`) came first
    // and was reported as THE declaration, and the real module's shorthand export was never followed to its function
    // (`PitLane.zoneOf` stopped at the stub; the position query reached PitGeom.zoneOf). Real modules first, then hop.
    const stubFile = uri => /(?:^|\/)[\w.-]*stub[\w.-]*\.js$/.test(this.rel(uri));
    defs.sort((x, y) => stubFile(x.uri) - stubFile(y.uri));
    if (method === "textDocument/definition") {
      const before = defs.length;
      await this.followExports(defs);
      for (const x of defs.slice(before)) if (x.targetUri && !x.uri) { x.uri = x.targetUri; x.range = x.targetSelectionRange || x.targetRange; }
    }
    const qualifications = [];
    if (factories.size) qualifications.push(`factory return: ${[...factories].slice(0, 6).join(", ")}`);
    if (populatedOwners > 1 || defs.length > 1) qualifications.push("multiple assignments/member contributions; candidates shown; runtime load order may determine the winner");
    if (unresolved.size) qualifications.push("a spread or dynamic source participates in overwrite order; candidates shown in source order");
    const ownerNote = d.kind === "cjs" ? `text match: ${d.file} ends in module.exports, so the checker scopes ${h} to that file`
      : d.kind === "script" ? `text match: repeated top-level var ${h} IIFEs form a reinjected browser global`
      : `text match: window.${h} is untyped for the checker`;
    const note = `${ownerNote}${qualifications.length ? `; ${qualifications.join("; ")}` : ""}`;
    const def = defs[0], p = { file: this.rel(def.uri), line0: def.range.start.line, col0: def.range.start.character };
    if (method !== "textDocument/references") return { p, result: method === "textDocument/hover" ? { contents: `(${note})` } : defs, note };
    const refs = await this.textRefs(parts, def, extra.context?.includeDeclaration !== false);
    if (extra.context?.includeDeclaration !== false) for (const other of defs.slice(1)) if (!refs.some(r => r.uri === other.uri && r.range.start.line === other.range.start.line && r.range.start.character === other.range.start.character)) refs.push(other);
    return { p, result: refs, note };
  }
  // U1 (#7432, #8021): most js/ modules are `const Head = (function () { function create(G) { … return { a, b }; }
  // return { create }; })()`, so `Head.member` names a member of the INSTANCE create(G) returns, which the checker
  // cannot see on Head (it used to answer "has no member" and send agents to grep). Find that create's top-level
  // `return { … }` in Head's file, resolve the member to its declaration, and ask the checker there.
  async createMember(file, h, member, method, extra = {}) {
    const defs = [];
    visit(this.astOf(file), (n) => {
      const fn = n.type === "FunctionDeclaration" && n.id?.name === "create" ? n
        : n.type === "VariableDeclarator" && n.id?.name === "create" && ["FunctionExpression", "ArrowFunctionExpression"].includes(n.init?.type) ? n.init : null;
      if (fn?.body?.type !== "BlockStatement") return;
      for (const r of fn.body.body) {
        if (r.type !== "ReturnStatement" || !r.argument) continue;
        for (const prop of this.objectMembers(file, r.argument).nodes.filter((x) => String(x.key.name ?? x.key.value) === member)) {
          const at = this.propertyTarget(file, prop);
          defs.push({ uri: this.uriOf(file), range: { start: { line: at.loc.start.line - 1, character: at.loc.start.column } } });
        }
      }
    });
    if (!defs.length) return null;
    const def = defs[0], p = { file: this.rel(def.uri), line0: def.range.start.line, col0: def.range.start.character };
    const note = `${member} is a member of the object ${h}.create(G) returns (an instance), declared at ${p.file}:${p.line0 + 1}:${p.col0 + 1}; answered at that position`;
    if (method === "textDocument/definition") return { p, result: defs, note };
    this.ensureOpen(p.file);
    const result = await this.request(method, { textDocument: { uri: def.uri }, position: def.range.start, ...extra });
    return { p, result, note };
  }
  facadeOf(h) {
    const facade = FACADES[h];
    return facade && fs.existsSync(path.join(this.root, facade.file)) ? facade : null;
  }
  // The member's row inside `const <literal> = {` (two-space indent, to the closing `};`): a location, or null.
  facadeImpl(impl, member) {
    if (!impl || !fs.existsSync(path.join(this.root, impl.file))) return null;
    const lines = this.textLines(impl.file), open = lines.findIndex(l => l.startsWith(`const ${impl.literal} = {`));
    const row = new RegExp(`^  (?:async\\s+)?(${member.replace(/[$]/g, "\\$")})\\s*[:(]`);
    for (let i = open + 1; open >= 0 && i < lines.length && !/^\};?/.test(lines[i]); i++) {
      const m = row.exec(lines[i]);
      if (m) return { uri: this.uriOf(impl.file), range: { start: { line: i, character: m.index + m[0].indexOf(member) } } };
    }
    return null;
  }
  async facade([h, member], method, extra) {
    // tsgo's workspace/symbol skips .d.ts files: read the interface block, then let the checker type the row.
    const { iface, file } = FACADES[h], lines = this.textLines(file);
    const open = lines.findIndex(l => new RegExp(`^\\s*(export\\s+)?interface\\s+${iface}\\b`).test(l));
    const row = new RegExp(`^\\s+(?:readonly\\s+)?(${member.replace(/[$]/g, "\\$")})\\??\\s*[:(]`);
    let p = null;
    for (let i = open + 1; open >= 0 && i < lines.length && !/^}/.test(lines[i]); i++) {
      const m = row.exec(lines[i]);
      if (m) { p = { file, line0: i, col0: m.index + m[0].indexOf(member) }; break; }
    }
    if (!p) throw Error(`${iface} (the ${h} façade, ${file}) has no member ${member}; a local (e.g. a js/game.js IIFE function) answers to the bare name: try lsp_symbols ${member} or lsp_definition ${member}`);
    const def = { uri: this.uriOf(file), range: { start: { line: p.line0, character: p.col0 } } }, note = `${h} is the ${iface} façade; contract row in ${file}`;
    if (method === "textDocument/references") return { p, result: await this.textRefs([h, member], def, extra.context?.includeDeclaration !== false), note: `${note}; uses are text matches of ${h}.${member}` };
    if (method === "textDocument/definition") {
      const impl = this.facadeImpl(FACADES[h].impl, member);
      return { p, result: impl ? [def, impl] : [def], note: impl ? `${note}; implementing row in ${FACADES[h].impl.file}` : note };
    }
    this.ensureOpen(p.file);
    return { p, result: await this.request(method, { textDocument: { uri: def.uri }, position: def.range.start, ...extra }), note };
  }
  // Every code (non-comment, non-string) occurrence of `A.b` / `A`, after the declaration
  // row; for `A.b`, also each file's `const { b } = A` / `const X = A` binding and the
  // uses of the local name that binding introduces (the checker sees none of them).
  // Whole-head aliases also accept the guarded forms agents write for window globals:
  // `typeof H !== "undefined" ? H : {}`, `(typeof H !== "undefined" && H) || {}`,
  // and `H || {}` / `window.H || {}` (e.g. `const PC = …` then `PC.VMAX`).
  /** The note a semantic zero gets when text still finds `.name` accesses: [] when it finds none. */
  zeroUseNote(a, p, scope) {
    const name = a.symbol ? a.symbol.split(".").at(-1) : /^[\w$]+/.exec((this.textLines(p.file)[p.line0] || "").slice(p.col0))?.[0];
    const hits = this.memberTextHits(name, scope);
    if (!hits.length) return [];
    const at = hits.slice(0, 6).map(h => `${h.file}:${h.line0 + 1}`).join(", ");
    return [`0 semantic uses, but ${hits.length} text match${hits.length === 1 ? "" : "es"} of .${name} (a member on an object the checker cannot type, e.g. a factory's return; verify each): ${at}${hits.length > 6 ? ", …" : ""}`];
  }
  // A semantic zero whose `.name` text accesses exist: those sites AS ROWS, so the header counts them. A header
  // reading "0 references" over a note listing 11 sites (refs penaltyWhy, 2026-11-20) taught agents to grep instead.
  zeroUseRows(a, p, scope) {
    // A qualified Head.member answer already ran the head-aware text fallback, which drops shadowed and unguarded
    // heads on purpose: there, every-`.member` rows would add exactly those. Rows only for a bare name or a position.
    if (a.symbol && a.symbol.includes(".")) return null;
    const name = a.symbol ? a.symbol.split(".").at(-1) : /^[\w$]+/.exec((this.textLines(p.file)[p.line0] || "").slice(p.col0))?.[0];
    const hits = this.memberTextHits(name, scope);
    if (!hits.length) return null;
    const uses = hits.map(h => ({ uri: this.uriOf(h.file), range: { start: { line: h.line0, character: h.col0 }, end: { line: h.line0, character: h.col0 + name.length } } }));
    return { uses, note: `0 semantic uses; all ${hits.length} row${hits.length === 1 ? " is a text match" : "s are text matches"} of .${name} (a member on an object the checker cannot type; verify each)` };
  }

  factoryOf(file, line0, col0) {
    const ast = this.astOf(file), refs = this.lexicalRefs(file), { starts } = this.textOf(file);
    if (!ast) return [];
    const fnTypes = ["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"];
    let target = null;
    visit(ast, n => { if (!target && n.type === "Identifier" && n.loc.start.line - 1 === line0 && col0 >= n.loc.start.column && col0 <= n.loc.end.column) target = refs.get(n.range[0]) || null; });
    if (!target) return [];
    const unwrap = o => o?.type === "CallExpression" && objectName(o.callee) === "Object.freeze" ? o.arguments[0] : o;
    const returned = fn => (fn.body?.type === "BlockStatement" ? fn.body.body.filter(n => n.type === "ReturnStatement").map(n => n.argument) : [fn.body]).map(unwrap).filter(o => o?.type === "ObjectExpression");
    const keyFor = (fn, variable) => {
      for (const object of returned(fn)) for (const prop of object.properties) {
        if (prop.type !== "Property" || prop.computed || prop.value.type !== "Identifier") continue;
        if (refs.get(prop.value.range[0]) === variable) return String(prop.key.name ?? prop.key.value);
      }
      return null;
    };
    const out = [];
    for (const statement of ast.body) {
      if (statement.type !== "VariableDeclaration") continue;
      for (const declarator of statement.declarations) {
        const top = declarator.id.type === "Identifier" && iife(declarator.init);
        if (!top) continue;
        visit(top.body, fn => {
          if (!fnTypes.includes(fn.type) || fn.type !== "FunctionDeclaration" || !fn.id) return;
          const member = keyFor(fn, target);
          if (!member) return;
          const made = refs.get(fn.id.range[0]), via = made && keyFor(top, made);
          if (via && !out.some(x => x.head === declarator.id.name && x.via === via && x.member === member)) out.push({ head: declarator.id.name, via, member });
        });
      }
    }
    void starts;
    return out;
  }
  factoryUses(file, line0, col0) {
    const found = this.factoryOf(file, line0, col0);
    if (!found.length) return null;
    const esc = x => x.replace(/[$]/g, "\\$"), files = [...this.mtimes.keys()].filter(x => !x.endsWith(".ts")).sort();
    const all = { head: found[0].head, via: found.map(f => f.via).join("/"), member: found[0].member, instances: [], uses: [] }, seen = new Set();
    for (const f of found) {
      const made = new RegExp(`([A-Za-z_$][\\w$]*)\\s*=(?!=)[^;\\n]*?(?<![\\w$.])${esc(f.head)}\\.${esc(f.via)}\\(`, "g"), instances = new Set();
      for (const x of files) {
        const { text } = this.textOf(x);
        if (!text.includes(`${f.head}.${f.via}(`)) continue;
        for (const m of text.matchAll(made)) { const pos = this.posOf(x, m.index); if (!this.nonCode(x, pos.line0, pos.col0)) instances.add(m[1]); }
      }
      if (!instances.size) continue;
      for (const i of instances) if (!all.instances.includes(i)) all.instances.push(i);
      const use = new RegExp(`(?<![\\w$])(?:${[...instances].map(esc).join("|")})\\s*\\??\\.\\s*(${esc(f.member)})(?![\\w$])`, "g");
      for (const x of files) {
        const { text } = this.textOf(x);
        if (!text.includes(f.member)) continue;
        for (const m of text.matchAll(use)) {
          const pos = this.posOf(x, m.index + m[0].length - f.member.length), key = `${x}:${pos.line0}:${pos.col0}`;
          if (seen.has(key) || this.nonCode(x, pos.line0, pos.col0)) continue;
          seen.add(key);
          all.uses.push({ uri: this.uriOf(x), range: { start: { line: pos.line0, character: pos.col0 }, end: { line: pos.line0, character: pos.col0 + f.member.length } }, factory: true });
        }
      }
    }
    return all;
  }
  factoryNote(f) {
    if (!f.uses.length) return `factory member ${f.head}.${f.via}().${f.member} has no named-instance matches here (aliases and instance handoffs may be missed)`;
    return `${f.uses.length} of them are text matches on instances of ${f.head}.${f.via}() (${f.instances.slice(0, 6).join(", ")}${f.instances.length > 6 ? ", …" : ""}).${f.member}; an instance passed on under another name is not followed`;
  }
  outsideFiles() {
    if (this._outside) return this._outside;
    const out = [];
    const add = (dir, re) => { try { for (const x of fs.readdirSync(path.join(this.root, dir)).sort()) if (re.test(x)) out.push(path.join(dir, x)); } catch {  } };
    add("", /\.(?:html|js|mjs)$/); add("worker", /\.(?:js|mjs)$/);
    return this._outside = out.filter(f => !f.startsWith(`${this.src}/`));
  }
  async outsideNote(a, p, scope) {
    const symbol = a.symbol || /^[\w$]+/.exec((this.textLines(p.file)[p.line0] || "").slice(p.col0))?.[0];
    if (!symbol || !/^[\w$.]+$/.test(symbol)) return [];
    // A position query names a bare identifier: only a script GLOBAL can be used by another page or the
    // service worker. A factory local (`update`) used to list every `update` in index.html.
    if (!a.symbol) {
      const variable = this.lexicalRefs(p.file).get(this.textOf(p.file).starts[p.line0] + p.col0);
      if (!variable || variable.scope?.type !== "global") return [];
    }
    const parts = symbol.split("."), esc = x => x.replace(/[$]/g, "\\$");
    const re = new RegExp(`(?<![\\w$])${parts.map(esc).join("\\s*\\??\\.\\s*")}(?![\\w$])`, "g");
    const inlineHits = [], scriptHits = [], files = new Set(this.outsideFiles());
    let inlineScriptRegions;
    // A named page can be nested even though automatic discovery is limited to root pages.
    if (scope && /\.html$/i.test(scope) && !scope.startsWith(`${this.src}/`)) files.add(scope);
    for (const f of files) {
      if (!inScope(f, scope)) continue;
      let text;
      try { text = fs.readFileSync(path.join(this.root, f), "utf8"); } catch { continue; }
      if (!text.includes(parts.at(-1))) continue;
      if (!/\.html$/i.test(f)) {
        for (const m of text.matchAll(re)) scriptHits.push(`${f}:${text.slice(0, m.index).split("\n").length}`);
        continue;
      }
      // Initialize and tools/list can run from a copied MCP directory without the shell generator.
      inlineScriptRegions ??= (await import("../gen/gen-shell.mjs")).inlineScriptRegions;
      const newlines = text.matchAll(/\r\n?|\n/g);
      let next = newlines.next(), line = 1;
      for (const { start, body, type, inTemplate } of inlineScriptRegions(text)) {
        if (inTemplate || !INLINE_JS_TYPES.has(type) || !body.includes(parts.at(-1))) continue;
        const mask = codeMask(body, { htmlComments: type !== "module" });
        for (const m of body.matchAll(re)) {
          if (mask[m.index]) continue;
          const offset = start + m.index;
          while (!next.done && next.value.index < offset) { line++; next = newlines.next(); }
          inlineHits.push(`${f}:${line}`);
        }
      }
    }
    const note = (hits, label, description) => `${hits.length} ${label} match${hits.length === 1 ? "" : "es"} of ${symbol} outside ${this.src}/ (${description}; not indexed, verify each): ${hits.slice(0, 6).join(", ")}${hits.length > 6 ? ", …" : ""}`;
    return [
      ...(inlineHits.length ? [note(inlineHits, "inline script text", "text evidence")] : []),
      ...(scriptHits.length ? [note(scriptHits, "text", "inline scripts, service worker, other pages")] : []),
    ];
  }
  /** #6492: the destructure and element-access uses of `h.member` the checker and textRefs miss: `{ key: local } = h`
   *  (renamed or defaulted, any head), a scenery callback's `{ member } = api` (SCENERY_API) and `h["member"]`. Rows: the
   *  key, then every lexical use of the local (`via` it). `others` lists the same name destructured from another object
   *  (a `bag` or `deps` argument): not followed, so the caller states it instead of a silent short count. */
  patternRows(h, member, scope = null) {
    const rows = [], others = [], unwrap = n => { while (n?.type === "ParenthesizedExpression") n = n.expression; return n; };
    const loc = (f, id, via) => ({ uri: this.uriOf(f), range: { start: { line: id.loc.start.line - 1, character: id.loc.start.column + quotedKeyOffset(id) } }, ...(via ? { via } : {}) });
    for (const f of [...this.mtimes.keys()].filter(f => !f.endsWith(".ts") && (!scope || inScope(f, scope))).sort()) {
      if (!this.textOf(f).text.includes(member)) continue;
      const ast = this.astOf(f);
      if (!ast) continue;
      const api = SCENERY_API.head === h && SCENERY_API.dirs.some(d => f.startsWith(`${this.src}/${d}`));
      visit(ast, n => {
        if (n.type === "MemberExpression" && n.computed && n.property.type === "Literal" && n.property.value === member && n.object.type === "Identifier" && n.object.name === h)
          rows.push(loc(f, n.property));
        if (n.type !== "VariableDeclarator" || n.id.type !== "ObjectPattern" || !n.init) return;
        const from = objectName(unwrap(n.init)).replace(/^(?:window|self|globalThis)\./, "");
        const ours = from === h || (api && from === SCENERY_API.local);
        for (const prop of n.id.properties) {
          if (prop.type !== "Property" || prop.computed || String(prop.key.name ?? prop.key.value) !== member) continue;
          const local = prop.value.type === "AssignmentPattern" ? prop.value.left : prop.value;
          if (!ours) { if (from && local.type === "Identifier") others.push({ ...loc(f, prop.key), label: `${f}:${prop.key.loc.start.line} (= ${from})` }); continue; }
          rows.push(loc(f, prop.key, local.name !== member ? local.name : null));
          const variable = local.type === "Identifier" && this.lexicalRefs(f).get(local.range[0]);
          for (const ref of variable?.references || []) if (ref.identifier.range[0] !== local.range[0]) rows.push(loc(f, ref.identifier, local.name));
        }
      });
    }
    return { rows, others };
  }
  patternNote(h, member, others, added) {
    const notes = [];
    if (added) notes.push(`${added} more through destructures the checker misses (\`{ key: local } = ${h}\`${SCENERY_API.head === h ? `, scenery \`{ ${member} } = api\`` : ""}, \`${h}["${member}"]\`)`);
    if (others.length) notes.push(`PARTIAL: ${others.length} destructure${others.length === 1 ? "" : "s"} of ${member} from another object not followed (a bag or deps argument may carry ${h}.${member}): ${others.slice(0, 6).map(o => o.label).join(", ")}${others.length > 6 ? ", …" : ""}`);
    return notes;
  }
  /** `.name` member accesses in code (not comments or strings) across the tree: the bounded text cross-check that
   *  keeps a semantic zero from reading as "unused" when the member sits on an object the checker cannot type,
   *  e.g. one a factory returns (`chunkedSys.mergeVisible(`, #5674). Rows: { file, line0, col0 }. */
  memberTextHits(name, scope) {
    if (!/^[A-Za-z_$][\w$]*$/.test(name || "")) return [];
    const re = new RegExp(`\\.${name.replace(/\$/g, "\\$")}(?![\\w$])`, "g"), out = [];
    for (const f of [...this.mtimes.keys()].filter(f => !f.endsWith(".ts") && inScope(f, scope)).sort()) {
      const { text } = this.textOf(f);
      if (!text.includes(name)) continue;
      for (const m of text.matchAll(re)) {
        const { line0, col0 } = this.posOf(f, m.index + 1);
        if (!this.nonCode(f, line0, col0)) out.push({ file: f, line0, col0 });
      }
    }
    return out;
  }

  async textRefs(parts, def, includeDeclaration = true) {
    const name = parts.at(-1), head = parts.slice(0, -1).join("."), esc = x => x.replace(/[$.]/g, "\\$&");
    const fallbackOwner = head && (this.windowDecl(head) || this.repeatedIifeDecl(head));
    const repeatedOwners = fallbackOwner?.kind === "script" ? this.repeatedIifeDecl(head, true) : [];
    const refs = includeDeclaration ? [def] : [], seen = new Set([`${def.uri}:${def.range.start.line}:${def.range.start.character}`]);
    const add = (f, i, col, via = false) => { const uri = this.uriOf(f), k = `${uri}:${i}:${col}`; if (!seen.has(k)) { seen.add(k); refs.push({ uri, range: { start: { line: i, character: col } }, ...(via ? { via } : {}) }); } };
    const usesOf = (f, re, nameLen, fromLine = 0, via = false) => {
      const { text, lines } = this.textOf(f);
      for (const m of text.matchAll(re)) {
        if (!startsName(text, m.index)) continue;
        const { line0, col0 } = this.posOf(f, m.index);
        if (line0 >= fromLine && !this.nonCode(f, line0, col0)) add(f, line0, col0 + m[0].length - nameLen, via);
      }
    };
    // Literal-first pattern (a leading lookbehind made V8 test every offset); the
    // boundary before the match is checked by hand: start of a name, or `window.`.
    const direct = new RegExp(`${parts.map(esc).join("\\??\\.")}(?![\\w$])`, "g");
    const startsName = (text, i) => !/[\w$.]/.test(text[i - 1] || "") || text.slice(Math.max(0, i - 7), i) === "window." && !/[\w$.]/.test(text[i - 8] || "");
    for (const f of [...this.mtimes.keys()].filter(f => !f.endsWith(".ts")).sort()) {
      const { text } = this.textOf(f);
      if (!text.includes(name) || (head && !text.includes(head))) continue;   // every ref spells the member name
      let lexicalOwner = null;
      const owner = fallbackOwner?.kind === "script" ? repeatedOwners.find(x => x.file === f) : fallbackOwner?.file === f ? fallbackOwner : null;
      if (owner && ["cjs", "script"].includes(owner.kind)) visit(this.astOf(f), n => {
        if (lexicalOwner || n.type !== "VariableDeclarator" || n.id.type !== "Identifier" || n.id.name !== head ||
          n.id.loc.start.line - 1 !== (owner.idLine0 ?? owner.line0) || n.id.loc.start.column !== (owner.idCol0 ?? n.id.loc.start.column)) return;
        lexicalOwner = this.lexicalRefs(f).get(n.id.range[0]) || null;
      });
      // The G façade is a `create(G)` PARAMETER in every module, never a global: `const {\n buildSelect, … } = G` in
      // js/race/race-settings.js was dropped from refs and callers G.buildSelect (B8, 2026-11-20).
      const validHead = n => this.facadeOf(head) ? n?.type === "Identifier" && n.name === head : ["cjs", "script"].includes(fallbackOwner?.kind)
        ? owner
          ? !!lexicalOwner && n?.type === "Identifier" && this.lexicalRefs(f).get(n.range[0]) === lexicalOwner
          : this.isGlobalHead(f, n, head)
        : this.isGlobalHead(f, n, head);
      if (parts.length < 2 || this.facadeOf(head)) usesOf(f, direct, name.length);
      else visit(this.astOf(f), n => {
        if (n.type !== "MemberExpression" || !validHead(n.object)) return;
        const member = n.computed && n.property.type === "Literal" ? n.property.value : !n.computed && n.property.type === "Identifier" ? n.property.name : null;
        if (member === name) add(f, n.property.loc.start.line - 1, n.property.loc.start.column + quotedKeyOffset(n.property));
      });
      if (parts.length < 2) continue;
      const bindings = [];
      const unwrap = n => { while (n?.type === "ParenthesizedExpression") n = n.expression; return n; };
      const emptyFallback = n => { n = unwrap(n); return n?.type === "ObjectExpression" && n.properties.length === 0 || n?.type === "Literal" && n.value === null; };
      const globalHead = n => validHead(unwrap(n));
      const typeofGuard = n => {
        n = unwrap(n);
        if (n?.type !== "BinaryExpression" || !["!==", "!="].includes(n.operator)) return false;
        const typ = x => { x = unwrap(x); return x?.type === "UnaryExpression" && x.operator === "typeof" && globalHead(x.argument); };
        const lit = x => { x = unwrap(x); return x?.type === "Literal" && x.value === "undefined"; };
        return typ(n.left) && lit(n.right) || lit(n.left) && typ(n.right);
      };
      const headAlias = n => {
        n = unwrap(n);
        if (globalHead(n)) return true;
        if (n?.type === "ConditionalExpression") return typeofGuard(n.test) && globalHead(n.consequent) && emptyFallback(n.alternate);
        if (n?.type !== "LogicalExpression" || n.operator !== "||" || !emptyFallback(n.right)) return false;
        const left = unwrap(n.left);
        return globalHead(left) || left?.type === "LogicalExpression" && left.operator === "&&" && typeofGuard(left.left) && globalHead(left.right);
      };
      visit(this.astOf(f), n => {
        if (n.type !== "VariableDeclarator" || !headAlias(n.init)) return;
        if (n.id.type === "ObjectPattern") for (const p of n.id.properties) {
          if (p.type !== "Property" || p.computed || (p.key.name || p.key.value) !== name) continue;
          const local = p.value.type === "AssignmentPattern" ? p.value.left : p.value;
          if (local.type === "Identifier") bindings.push({ local, key: p.key });
        }
        if (n.id.type === "Identifier") bindings.push({ local: n.id, whole: true });
      });
      for (const { local, key, whole } of bindings) {
        this.ensureOpen(f);
        const position = { line: local.loc.start.line - 1, character: local.loc.start.column };
        const found = await this.request("textDocument/references", { textDocument: { uri: this.uriOf(f) }, position, context: { includeDeclaration: false } }) || [];
        if (key) add(f, key.loc.start.line - 1, key.loc.start.column, local.name);
        for (const r of found) {
          if (r.uri !== this.uriOf(f)) continue;
          const pos = r.range.start;
          if (pos.line === position.line && pos.character === position.character) continue;
          if (!whole) add(f, pos.line, pos.character, local.name);
          else {
            const tail = this.textLines(f)[pos.line].slice(pos.character + local.name.length);
            const m = new RegExp(`^\\??\\.${esc(name)}(?![\\w$])`).exec(tail);
            if (m) add(f, pos.line, pos.character + local.name.length + m[0].length - name.length, local.name);
          }
        }
      }
    }
    return refs;
  }
  // tsgo sometimes stops a definition at the IIFE's shorthand export; one more
  // hop from there reaches the function itself (added in place, deduplicated).
  async followExports(locs) {
    const key = l => `${l.uri || l.targetUri}:${(l.range || l.targetSelectionRange).start.line}`;
    const seen = new Set(locs.map(key));
    // Pipeline definition hops: each export/alias row is independent, and under
    // a contended CI runner serial round-trips dominate the MCP client case.
    // A chain needs more than one hop: `Tracks.curvature` exports a local that
    // destructures `TrackSpline.curvature` (export → alias → spline.js [def]).
    // Follow only the rows each round added, a bounded number of rounds.
    let frontier = [...locs];
    for (let round = 0; round < 4 && frontier.length; round++) {
      const hops = await Promise.all(frontier.map(async l => {
        const uri = l.uri || l.targetUri, start = (l.range || l.targetSelectionRange).start, file = this.rel(uri);
        if (!["export", "alias"].includes(this.tag(file, start.line, start.character))) return [];
        this.ensureOpen(file);
        return (await this.request("textDocument/definition", { textDocument: { uri }, position: start })) || [];
      }));
      frontier = [];
      for (const n of hops.flat()) {
        if (!seen.has(key(n))) { seen.add(key(n)); locs.push(n); frontier.push(n); }
      }
    }
  }
  // One member, whichever module names it: the fixed point over its def, export and alias rows. A def row's
  // references (the declaring file's own calls), an export row's (the public `Head.member` uses and the
  // destructures `const { x } = Head` elsewhere), an alias binding's (its uses, tagged `via`), and a definition hop
  // from each export or alias row. A destructured member re-exported by a shorthand (`return { x }`) is the same
  // member under the next module's name: `refs TrackSpline.curvature` answered 16 of the 68 sites that
  // `refs Tracks.curvature` found (B13, 2026-11-20). Bounded rounds; returns new rows and says if a frontier remains.
  async memberClosure(locs, { seed = null, includeDeclaration = true, rounds = 6 } = {}) {
    const norm = l => l.targetUri ? { uri: l.targetUri, range: l.targetSelectionRange || l.targetRange } : l;
    const key = l => `${l.uri}\u0000${l.range.start.line}:${l.range.start.character}`;
    const tagOf = l => this.tag(this.rel(l.uri), l.range.start.line, l.range.start.character);
    const js = l => !!l?.uri?.startsWith("file:") && /\.(?:[cm]?js)$/.test(l.uri) && this.mtimes.has(this.rel(l.uri));
    const all = locs.map(norm), seen = new Set(all.map(key)), added = [], expanded = new Set();
    const add = (l, next) => { const k = key(l); if (seen.has(k)) return; seen.add(k); added.push(l); next.push(l); };
    const request = async (method, uri, position, extra = {}) => {
      const file = this.rel(uri);
      try {
        this.ensureOpen(file);
        const result = await this.request(method, { textDocument: { uri }, position, ...extra });
        return [].concat(result || []).map(norm);
      } catch (error) {
        throw Error(`Alias traversal incomplete at ${file}:${position.line + 1}:${position.character + 1}; retry this LSP query (${error.message})`, { cause: error });
      }
    };
    const refsAt = (uri, position) => request("textDocument/references", uri, position, { context: { includeDeclaration: true } });
    const defsAt = async (uri, position) => (await request("textDocument/definition", uri, position)).filter(l => js(l) && tagOf(l) === "def");
    let frontier = [...all];
    if (seed) for (const d of await defsAt(this.uriOf(seed.file), { line: seed.line0, character: seed.col0 })) add(d, frontier);
    const expandable = l => js(l) && !expanded.has(key(l)) && ["def", "export", "alias"].includes(tagOf(l));
    for (let round = 0; round < rounds && frontier.length; round++) {
      const jobs = frontier.filter(expandable);
      for (const l of jobs) expanded.add(key(l));
      const found = await Promise.all(jobs.map(async l => {
        const tag = tagOf(l), out = [];
        if (tag === "alias") {
          const f = this.rel(l.uri), binding = this.aliasBindingAt(f, l.range.start.line, l.range.start.character);
          // A local binding is used only in its own file: its rows there are `via` it; a row elsewhere is public.
          if (binding) for (const r of await refsAt(l.uri, { line: binding.line, character: binding.character }))
            if (r.uri !== l.uri || r.range.start.line !== binding.line || r.range.start.character !== binding.character) out.push(r.uri === l.uri ? { ...r, via: binding.name } : r);
        } else out.push(...await refsAt(l.uri, l.range.start));
        if (tag !== "def") out.push(...await defsAt(l.uri, l.range.start));
        return out;
      }));
      frontier = [];
      for (const batch of found) for (const r of batch) if (js(r)) add(r, frontier);
    }
    return { rows: includeDeclaration ? added : added.filter(l => tagOf(l) !== "def"), limited: frontier.some(expandable) };
  }
  rank(l) { return TAG_RANK[this.tag(this.rel(l.uri), l.range.start.line, l.range.start.character)]; }
  // Location rows, paged (offset/limit). References carry the enclosing function
  // (`(GameHud › updateDash)`); format "concise" drops the source text.
  async locRows(locs, { limit = MAX_ROWS, offset = 0, declFirst = false, where = false, concise = false, render = true } = {}) {
    const list = (Array.isArray(locs) ? locs : locs ? [locs] : []).map(l => l.targetUri ? { uri: l.targetUri, range: l.targetSelectionRange || l.targetRange } : l);
    // A definition through an IIFE's `return { …, name, … }` is the export, not the body: list the declaration first.
    // Within a tag, a placeholder (a *stub*.js file) after the real module: the first [def] names the declaration (B2).
    const stub = l => /(?:^|\/)[\w.-]*stub[\w.-]*\.js$/.test(this.rel(l.uri)) ? 1 : 0;
    if (declFirst) list.sort((a, b) => this.rank(a) - this.rank(b) || stub(a) - stub(b));
    else list.sort((a, b) => a.uri.localeCompare(b.uri) || a.range.start.line - b.range.start.line || a.range.start.character - b.range.start.character);
    const page = render ? list.slice(offset, offset + limit) : [];
    // Pipeline enclosing-function lookups: outlineOf caches per file, but the
    // first hit per file is still an LSP round-trip — serializing the page made
    // Tracks.curvature refs alone cost tens of seconds on a busy runner.
    const rows = await Promise.all(page.map(async l => {
      const f = this.rel(l.uri), { line, character } = l.range.start;
      return this.row(f, line, character, true, { where: where ? await this.where(f, line, character).catch(() => null) : null, source: !concise });
    }));
    const per = {};
    for (const l of list) { const f = this.rel(l.uri); per[f] = (per[f] || 0) + 1; }
    const byFile = Object.entries(per).sort((a, b) => b[1] - a[1]);
    return { total: list.length, list, byFile, tags: list.map(l => this.tag(this.rel(l.uri), l.range.start.line, l.range.start.character)), files: new Set(list.map(l => l.uri)).size, rows, offset, truncated: list.length > offset + limit };
  }
  stopCompiler() { clearTimeout(this.idle); try { this.kill(); } finally { this.reset(); } }
  stop() { this.scriptEdges?.stop(); this.stopCompiler(); }
}

const str = (description, maxLength = 400) => ({ type: "string", minLength: 1, maxLength, description });
const int = (description, minimum = 1, maximum = 1000000) => ({ type: "integer", minimum, maximum, description });
const where = {
  symbol: str("Name or Head.member (or file+line)"),
  file: str("Repo path, e.g. js/ui/hud.js"),
  line: int("Line"), column: int("Column (default 1)"),
};
// Positions are ONE-based and rows tagged [def|export|alias|use]: the server instructions say so once, so the
// per-tool text does not repeat it (#11187). readOnlyHint makes destructiveHint moot, so it is not published.
const def = (name, description, properties, required = []) => ({ name, description,
  inputSchema: { type: "object", properties, required, additionalProperties: false },
  annotations: { readOnlyHint: true, openWorldHint: false } });
const page = { offset: int("Rows to skip (paging)", 0, 100000), limit: int(`Rows (default ${MAX_ROWS})`, 1, 2000) };
const format = { format: { type: "string", enum: ["detailed", "concise"], description: "Default detailed; concise: no source" } };
const scoped = { path: str("Optional file or directory scope") };
const BATCH_TOOLS = ["lsp_definition", "lsp_references", "lsp_callers", "lsp_outline", "lsp_symbols", "lsp_hover"];
const BATCH_MAX_ITEMS = 6;
const BATCH_MAX_ROWS = 20;
const BATCH_ITEM_BYTES = 2048;
const CHANGE_MAX_FILES = 8;
const CHANGE_START_BUDGET_MS = 30000;
const CHANGE_PROVIDER_LIMIT = 128;
const CHANGE_OMISSION_SAMPLES = 24;
export const TOOLS = [
  def("lsp_definition", "Where is it defined? A global, Head.member, G.<member> or a local. Rows `file:line:col  [tag] source`, the real declaration first; same-named top-level functions all listed. body: true appends the declaration's source, saving a Read.",
    { ...where, ...scoped, ...format, body: { type: "boolean", description: "Append the first [def]'s source" }, maxLines: int(`Body line cap (default ${BODY_LINES})`, 1, 400) }),
  def("lsp_references", "Who uses it? Every reference across js/ by file, each row tagged and naming its enclosing `(Module › fn)`. Semantic (skips comments, strings, other objects' same-named members); window.X globals and G.<member> fall back to labelled text matches. files: true prints per-file counts only.",
    { ...where, ...scoped, includeDeclaration: { type: "boolean", description: "Include the declaration (default true)" }, ...page, ...format,
      files: { type: "boolean", description: "Per-file counts only, no rows" } }),
  def("lsp_callers", "Impact before an edit: one row per calling function `file:line  Module › fn  ×N (lines …)`, grouped from its uses (not the declaration, export or alias rows).",
    { ...where, ...scoped, ...page, ...format, files: { type: "boolean", description: "Per-file counts only, no rows" } }),
  { name: "lsp_outline", description: "A module's shape without reading it: pass `symbol` (an IIFE global or window.X object) or `file`. Members, exported first, with kind, line and first source line. all: true adds internal members.",
    inputSchema: { type: "object",
      properties: { symbol: str("A global, e.g. Liveries"), file: where.file, all: { type: "boolean", description: "Also internal members" }, ...page, ...format },
      required: [], additionalProperties: false },
    requiredOneOf: [{ required: ["symbol"] }, { required: ["file"] }],
    annotations: { readOnlyHint: true, openWorldHint: false } },
  def("lsp_symbols", "Workspace symbol search by name or prefix: declarations (exact name first, top-level before nested); aliases collapsed to a count.",
    { query: str("Name or prefix, e.g. GameHud"), limit: int("Rows (default 30)", 1, MAX_ROWS), offset: page.offset }, ["query"]),
  def("lsp_hover", "Inferred type and JSDoc. JS parameters without JSDoc read as any.", where),
  def("lsp_diagnostics", "After an edit: the errors it INTRODUCED in one file. Checks it as // @ts-check for high-signal codes (unknown name, typo, arity, const assign, non-function call, redeclare, syntax), minus those at git HEAD; when config or dependencies differ from HEAD it reports current diagnostics, labelled. all: true lists every one.",
    { file: where.file, all: { type: "boolean", description: "Also those present at HEAD" } }, ["file"]),
  def("lsp_diagnostics_change", "Plan diagnostics for working-tree JS changes vs HEAD (untracked sources and declared manifest dependents included). The default plan starts no compiler; dryRun:false checks the bounded list.",
    { dryRun: { type: "boolean", description: "Plan only (default true)" },
      includeDependents: { type: "boolean", description: "Add manifest dependents (default true)" },
      maxFiles: int(`Candidate limit (default ${CHANGE_MAX_FILES})`, 1, CHANGE_MAX_FILES),
      budgetMs: int(`Start budget ms (default ${CHANGE_START_BUDGET_MS})`, 1, CHANGE_START_BUDGET_MS) }),
  def("lsp_script_edges", "Load-edge evidence for a manifest classic script: bundle positions, declared edges, static evaluation- and call-time reads, typeof-guarded reads, unresolved sites. Starts no TypeScript, runs no game code.",
    { file: str("Repo path of a manifest script"),
      direction: { type: "string", enum: ["dependencies", "dependents"], description: "Default dependencies" },
      kind: { type: "string", enum: EDGE_KINDS, description: "Filter before paging" },
      offset: page.offset, limit: int(`Rows (default ${EDGE_PAGE_SIZE})`, 1, EDGE_PAGE_LIMIT) }, ["file"]),
  def("lsp_query_batch", `Run up to ${BATCH_MAX_ITEMS} navigation queries in order with one workspace refresh: ${BATCH_TOOLS.join(", ")}. Errors are per item; each item is capped at ${BATCH_MAX_ROWS} rows and ${BATCH_ITEM_BYTES} JSON bytes.`,
    { queries: { type: "array", minItems: 1, maxItems: BATCH_MAX_ITEMS, items: { type: "object", properties: {
      id: str("Unique result ID", 48), tool: str("One of the tools above", 40),
      args: { type: "object", description: "That tool's arguments" },
    }, required: ["id", "tool"], additionalProperties: false } },
    budgetMs: int("Start budget ms (default 10000)", 1, 30000) }, ["queries"]),
];

// Shape A (#12228): the listing is two routers. `lsp {op}` runs one navigation route and `lsp_diagnostics {mode}`
// one diagnostics route; every TOOLS name stays callable, unlisted, for one release. A router's schema is the flat
// union of its routes' fields (no top-level oneOf: the Anthropic API refuses it), so the route still checks the
// per-op fields and names the missing or unknown one.
export const LSP_OPS = { definition: "lsp_definition", references: "lsp_references", callers: "lsp_callers", outline: "lsp_outline",
  symbols: "lsp_symbols", hover: "lsp_hover", edges: "lsp_script_edges", batch: "lsp_query_batch" };
export const DIAGNOSTIC_MODES = { file: "lsp_diagnostics", change: "lsp_diagnostics_change" };
const routeProps = (...names) => Object.assign({}, ...names.map(name => TOOLS.find(t => t.name === name).inputSchema.properties));
export const ROUTERS = [
  def("lsp", "Code navigation for js/, one route per op. definition (where is it defined; body: true appends the source), references (every use, tagged, with its enclosing fn; files: true for per-file counts), callers (one row per calling function) and hover (type and JSDoc) take symbol, or file+line[+column]. outline takes symbol or file: a module's members. symbols takes query: declarations by name or prefix. edges takes file: a manifest script's load edges. batch takes queries: up to " + BATCH_MAX_ITEMS + " of the first six ops with one refresh. E.g. {op:\"references\",symbol:\"PhysicsConsts.MAX_RPM\",files:true}; {op:\"definition\",symbol:\"Liveries.forTeam\",body:true}; {op:\"outline\",file:\"js/ui/hud.js\"}.",
    { op: { type: "string", enum: Object.keys(LSP_OPS) },
      ...routeProps("lsp_definition", "lsp_references", "lsp_callers", "lsp_hover"),
      file: str("Repo path, e.g. js/ui/hud.js"),
      query: str("symbols: name or prefix, e.g. GameHud"),
      all: { type: "boolean", description: "outline: also internal members" },
      direction: { type: "string", enum: ["dependencies", "dependents"], description: "edges: default dependencies" },
      kind: { type: "string", enum: EDGE_KINDS, description: "edges: filter before paging" },
      queries: { type: "array", minItems: 1, maxItems: BATCH_MAX_ITEMS, description: "batch", items: { type: "object", properties: {
        id: str("Unique result ID", 48), op: { type: "string", enum: Object.keys(LSP_OPS).slice(0, 6) },
        args: { type: "object", description: "That op's arguments" },
      }, required: ["id", "op"], additionalProperties: false } },
      budgetMs: int("batch: start budget ms (default 10000)", 1, 30000) }, ["op"]),
  def("lsp_diagnostics", "After an edit. mode file (default): the errors the edit INTRODUCED in one file, checked as // @ts-check for high-signal codes (unknown name, typo, arity, const assign, non-function call, redeclare, syntax) minus those at git HEAD; all: true lists every one. mode change: plan diagnostics for all working-tree JS changes vs HEAD (untracked sources and manifest dependents included); the plan starts no compiler, dryRun: false checks the bounded list.",
    { mode: { type: "string", enum: Object.keys(DIAGNOSTIC_MODES), description: "Default file" }, ...routeProps("lsp_diagnostics", "lsp_diagnostics_change") }),
];
/** A router call → the route it runs and that route's arguments; any other name passes through. */
export function resolveRoute(name, a) {
  if (name !== "lsp" && name !== "lsp_diagnostics") return { name, a };
  if (!a || typeof a !== "object" || Array.isArray(a)) throw Error("arguments must be an object");
  if (name === "lsp") {
    const { op, ...rest } = a;
    if (!Object.hasOwn(LSP_OPS, op ?? "")) throw Error(`${op === undefined ? "Missing argument: op" : "Unknown op"}; op must be one of: ${Object.keys(LSP_OPS).join(", ")}`);
    if (op === "batch" && Array.isArray(rest.queries)) rest.queries = rest.queries.map(item => {
      if (!item || typeof item !== "object" || Array.isArray(item) || item.op === undefined) return item;
      const { op: itemOp, ...other } = item;
      return "tool" in other ? { ...other, op: itemOp } : { ...other, tool: Object.hasOwn(LSP_OPS, itemOp) ? LSP_OPS[itemOp] : String(itemOp) };
    });
    return { name: LSP_OPS[op], a: rest, via: `lsp op ${op}` };
  }
  const { mode = "file", ...rest } = a;
  if (!Object.hasOwn(DIAGNOSTIC_MODES, mode)) throw Error(`mode must be one of: ${Object.keys(DIAGNOSTIC_MODES).join(", ")}`);
  return { name: DIAGNOSTIC_MODES[mode], a: rest, via: `lsp_diagnostics mode ${mode}` };
}

// The published listing (#11187): the routers minus what only the handler reads. callTool enforces the string and
// integer bounds and the symbol-or-file rule from TOOLS and names them in its error, so the listing omits them.
const HANDLER_ONLY_BOUNDS = ["minLength", "maxLength", "minimum", "maximum"];
function publishedSchema(schema) {
  if (!schema || typeof schema !== "object") return schema;
  const out = {};
  for (const [k, v] of Object.entries(schema)) {
    if (HANDLER_ONLY_BOUNDS.includes(k) && typeof v === "number") continue;
    if (k === "properties") out[k] = Object.fromEntries(Object.entries(v).map(([name, prop]) => [name, publishedSchema(prop)]));
    else if (k === "items") out[k] = publishedSchema(v);
    else out[k] = v;
  }
  return out;
}
export const LISTED_TOOLS = ROUTERS.map(tool => ({ ...tool, inputSchema: publishedSchema(tool.inputSchema) }));

/** symbol + file → file + line + column of that symbol in that file: its declaration first, else its first use
 *  (only on `line` when one is given). Throws when the file does not name it. */
export function fileScopedSymbol(lsp, a) {
  const names = a.symbol.split("."), leaf = names.at(-1), esc = leaf.replace(/[$]/g, "\\$");
  const file = lsp.inRoot(a.file);
  const lines = lsp.textLines(file), source = lines.join("\n"), mask = codeMask(source), starts = [0];
  for (const line of lines) starts.push(starts.at(-1) + line.length + 1);
  const locate = (line, column) => {
    const { symbol, ...rest } = a;
    return { ...rest, line: line + 1, column: column + 1 };
  };
  const rows = a.line != null ? [a.line - 1] : lines.map((_, i) => i);
  if (names.length === 2) {
    const properties = lsp.moduleDeclarations(file, names[0])
      .flatMap(declaration => lsp.memberProperties(file, declaration, leaf));
    // A module can export a local binding without ever spelling Head.member in this file.
    const sites = [...properties.map(p => lsp.propertyTarget(file, p)), ...properties.map(p => p.key)];
    const site = sites.find(node => a.line == null || node.loc.start.line === a.line);
    if (site) return locate(site.loc.start.line - 1, site.loc.start.column + quotedKeyOffset(site));
  }
  if (names.length > 1) {
    let index = 0;
    for (const match of source.matchAll(qualifiedPattern(names))) {
      if (mask[match.index] || !startsQualifiedReceiver(source, match.index)) continue;
      const pos = qualifiedMemberIndex(match);
      while (starts[index + 1] <= pos) index++;
      if ((match.indices.at(-3) && mask[pos]) || (a.line != null && index !== a.line - 1)) continue;
      return locate(index, pos - starts[index]);
    }
  } else {
    // Strong declarations first, then method or property declarations, then uses.
    const name = `(${esc})(?![\\w$])`;
    const strong = new RegExp(`\\b(?:function\\*?|class|const|let|var)\\s+${name}`, "gd");
    const weak = new RegExp(`(?:^\\s*(?:async\\s+)?|[{,]\\s*)${name}(?=\\s*(?:\\([^)]*\\)\\s*\\{|=(?!=)|:|$|[,;]))`, "gd");
    const use = new RegExp(`(?<![\\w$])${name}`, "gd");
    for (const re of [strong, weak, use]) for (const i of rows) {
      for (const match of (lines[i] || "").matchAll(re)) {
        const [column] = match.indices[1];
        if (!mask[starts[i] + column]) return locate(i, column);
      }
    }
  }
  throw Error(`${a.symbol} does not appear in ${a.file}${a.line != null ? ` at line ${a.line}` : ""}; pass symbol alone or file+line`);
}

function boundedBatchItem(item, guidance = "Run this item separately for more.") {
  if (Buffer.byteLength(JSON.stringify(item)) <= BATCH_ITEM_BYTES) return item;
  const note = `\n… Batch output clipped. ${guidance}`;
  let end = Math.min(item.text.length, BATCH_ITEM_BYTES);
  for (;;) {
    const text = item.text.slice(0, end).replace(/[\uD800-\uDBFF]$/u, "") + note;
    const clipped = { ...item, text, truncated: true };
    if (Buffer.byteLength(JSON.stringify(clipped)) <= BATCH_ITEM_BYTES) return clipped;
    end = Math.floor(end / 2);
  }
}

function changeSource(lsp, file) {
  return typeof file === "string" && file.startsWith(`${lsp.src}/`) &&
    !file.split("/").includes("..") && /\.[cm]?js$/.test(file);
}

function changeFileProblem(workspace, file) {
  const absolute = path.resolve(workspace, file);
  try {
    return fs.lstatSync(absolute).isFile() && fs.realpathSync(absolute) === absolute ? null : "non-canonical-file";
  } catch (error) {
    return error.code === "ENOENT" ? "removed" : "file-unavailable";
  }
}

function planChangeDiagnostics(lsp, workspace, head, changed, includeDependents, maxFiles) {
  const candidates = [], seen = new Set(), omitted = [], omissionsByReason = {};
  const recordOmission = (file, reason) => {
    omissionsByReason[reason] = (omissionsByReason[reason] ?? 0) + 1;
    if (omitted.length < CHANGE_OMISSION_SAMPLES) omitted.push({ file: file.slice(0, 240), reason });
  };
  function consider(file, provenance) {
    if (typeof file !== "string" || seen.has(file)) return;
    seen.add(file);
    if (!changeSource(lsp, file)) return recordOmission(file, "outside-javascript-scope");
    if (Buffer.byteLength(JSON.stringify(file)) > 512) return recordOmission(file, "path-too-long");
    if (candidates.length >= maxFiles) return recordOmission(file, "file-limit");
    const problem = changeFileProblem(workspace, file);
    if (problem) return recordOmission(file, problem);
    candidates.push({ file, ...provenance });
  }

  for (const file of changed) consider(file, { reason: "changed" });
  const providers = changed.filter(file => changeSource(lsp, file) && Buffer.byteLength(JSON.stringify(file)) <= 512);
  let dependents = includeDependents ? "no-changed-provider" : "disabled";
  if (includeDependents && providers.length) {
    let edges;
    try {
      const graph = lsp.scriptEdges ??= new ScriptEdges(workspace);
      edges = graph.declaredDependents(new Set(providers.slice(0, CHANGE_PROVIDER_LIMIT)));
    } catch { dependents = "manifest-unavailable"; }
    if (edges) {
      dependents = "direct-manifest";
      for (const { consumer, provider, manifestKey, manifestPosition } of edges)
        consider(consumer, { reason: "declared-dependent", provider, manifestKey, manifestPosition });
    }
  }
  return { head, changedCount: changed.length, candidates, omitted, omissionsByReason,
    coverage: { dependents, manifestChanged: changed.includes("tools/manifest.cjs"),
      unscannedProviders: includeDependents ? Math.max(0, providers.length - CHANGE_PROVIDER_LIMIT) : 0 } };
}

async function diagnoseChange(lsp, { dryRun = true, includeDependents = true, maxFiles = CHANGE_MAX_FILES, budgetMs = CHANGE_START_BUDGET_MS }) {
  const deadline = performance.now() + budgetMs;
  const git = args => execFileSync("git", args, { cwd: lsp.root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: 2 * 1024 * 1024, timeout: 5000 });
  const headRevision = () => git(["rev-parse", "--verify", "HEAD"]).trim();
  const workspace = fs.realpathSync(lsp.root);
  if (fs.realpathSync(git(["rev-parse", "--show-toplevel"]).trim()) !== workspace)
    throw Error("Change diagnostics require the Git workspace root");
  const head = headRevision();
  const tracked = git(["diff", "--name-only", "--no-renames", "-z", head, "--"]);
  const untracked = git(["ls-files", "--others", "--exclude-standard", "-z"]);
  const changed = [...new Set([...tracked.split("\0"), ...untracked.split("\0")].filter(Boolean))].sort();
  const plan = planChangeDiagnostics(lsp, workspace, head, changed, includeDependents, maxFiles);
  const results = [];
  let stopped = headRevision() === head ? null : "head-changed";
  if (!dryRun) {
    for (const { file } of plan.candidates) {
      if (stopped) break;
      if (performance.now() >= deadline) { stopped = "start-budget"; break; }
      const problem = changeFileProblem(workspace, file);
      try {
        if (problem) throw Error(`File became unavailable after planning (${problem})`);
        const text = await lsp.diagnose(file, false, head);
        results.push(boundedBatchItem({ file, text, isError: false }, "Call lsp_diagnostics for this file to see more."));
      } catch (error) {
        results.push(boundedBatchItem({ file, text: String(error?.message || error), isError: true }));
      }
      if (headRevision() !== head) stopped = "head-changed";
    }
  }
  const result = { dryRun, plan, results, stopped, unstarted: dryRun ? [] : plan.candidates.slice(results.length).map(r => r.file) };
  return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result, isError: false };
}

async function queryBatch(lsp, { queries, budgetMs = 10000 }) {
  const ids = new Set(), items = [], deadline = performance.now() + budgetMs;
  let prepared = false, generation;
  const prepare = async () => {
    if (prepared && generation === lsp.generation) return;
    prepared = false;
    await lsp.prepare();
    generation = lsp.generation;
    prepared = true;
  };
  for (const [index, request] of queries.entries()) {
    const { id, tool, args } = request ?? {};
    const validId = typeof id === "string" && /^[\w.-]{1,48}$/.test(id);
    const base = { index, id: validId ? id : null, tool: BATCH_TOOLS.includes(tool) ? tool : null };
    try {
      if (!request || typeof request !== "object" || Array.isArray(request) ||
          Object.keys(request).some(key => !["id", "tool", "args"].includes(key))) throw Error("A batch item needs id, tool and optional args");
      if (!validId || ids.has(id)) throw Error("Each batch item needs a unique ID with 1–48 letters, digits, underscores, periods or dashes");
      ids.add(id);
      if (!base.tool) throw Error(`Tool must be one of: ${BATCH_TOOLS.join(", ")} (as op: ${BATCH_TOOLS.map(t => t.slice(4)).join(", ")})`);
      if (args?.files === true) throw Error("Use a standalone query for per-file counts");
      if (args?.limit > BATCH_MAX_ROWS) throw Error(`Batch item limit must be at most ${BATCH_MAX_ROWS}`);
      if (performance.now() >= deadline) throw Error("Batch start budget expired before this item");
      const result = await callTool(lsp, tool, args, { prepare, batch: true });
      items.push(boundedBatchItem({ ...base, isError: result.isError, text: result.content[0].text }));
    } catch (error) {
      items.push(boundedBatchItem({ ...base, isError: true, text: error.message }));
    }
  }
  const result = { items };
  return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result, isError: false };
}

function oneOfBranchCount(args, branches) {
  return branches.filter(branch => (branch.required || []).every(key => args[key] != null)).length;
}
export async function callTool(lsp, name, a = {}, { prepare = () => lsp.prepare(), batch = false } = {}) {
  let via = "";
  try {
    ({ name, a, via = "" } = resolveRoute(name, a));
    const tool = TOOLS.find(t => t.name === name);
    if (!tool) throw Error(`Unknown tool: ${name}`);
    if (!a || typeof a !== "object" || Array.isArray(a)) throw Error("arguments must be an object");
    for (const k of Object.keys(a)) if (!Object.hasOwn(tool.inputSchema.properties, k)) throw Error(`Unknown argument${via && ` for ${via}`}: ${k}; valid: ${Object.keys(tool.inputSchema.properties).join(", ")}`);
    const oneOf = tool.requiredOneOf;
    if (oneOf?.length) {
      const matches = oneOfBranchCount(a, oneOf);
      if (matches === 0) throw Error(`Missing argument: ${oneOf[0].required[0]}`);
      if (matches !== 1) throw Error("lsp_outline takes symbol or file (one of them)");
    } else for (const k of tool.inputSchema.required) if (a[k] == null) throw Error(`Missing argument${via && ` for ${via}`}: ${k}`);
    for (const [k, value] of Object.entries(a)) {
      const schema = tool.inputSchema.properties[k];
      if (schema.type === "string" && (typeof value !== "string" || value.length < schema.minLength || value.length > schema.maxLength)) throw Error(`${k} must be a string of ${schema.minLength || 1}–${schema.maxLength || 400} characters`);
      if (schema.type === "integer" && (!Number.isInteger(value) || value < schema.minimum || value > schema.maximum)) throw Error(`${k} must be an integer from ${schema.minimum} to ${schema.maximum}`);
      if (schema.type === "boolean" && typeof value !== "boolean") throw Error(`${k} must be a boolean`);
      if (schema.type === "array" && (!Array.isArray(value) || value.length < schema.minItems || value.length > schema.maxItems))
        throw Error(`${k} must contain ${schema.minItems}–${schema.maxItems} items`);
      if (schema.enum && !schema.enum.includes(value)) throw Error(`${k} must be one of: ${schema.enum.join(", ")}`);
    }
    if (name === "lsp_query_batch") return await queryBatch(lsp, a);
    if (name === "lsp_diagnostics_change") return await diagnoseChange(lsp, a);
    if (name === "lsp_script_edges") {
      const file = scopePath(a.file);
      const edges = lsp.scriptEdges ??= new ScriptEdges(lsp.root);
      return await edges.query({ ...a, file });
    }
    if (a.file && name !== "lsp_diagnostics" && !sourceLanguage(a.file))
      throw Error(`unsupported language: ${a.file}; navigation supports JavaScript (.js/.mjs/.cjs) and TypeScript (.ts/.mts/.cts)`);
    if (a.symbol !== undefined && !/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(a.symbol)) throw Error("symbol must be Name or Head.member");
    // symbol + file (#8055 S7): a file-scoped lookup, not an error. Anchor on the symbol's declaration in that file
    // (else its first use there; on `line` when given) and answer as file+line+column.
    if (a.symbol && a.file && name !== "lsp_outline") {
      // The lookup reads cached lines, so refresh them from disk first (#16086); the query below reuses that pass.
      await prepare();
      prepare = async () => {};
      a = fileScopedSymbol(lsp, a);
    }
    if ((a.line !== undefined || a.column !== undefined) && !a.file) throw Error("line and column need file");
    if (!["lsp_symbols", "lsp_diagnostics", "lsp_outline"].includes(name) && !a.file && !a.symbol) throw Error("pass symbol (Name or Head.member) or file+line[+column]");
    if (a.file && a.line == null && !["lsp_diagnostics", "lsp_outline"].includes(name)) throw Error("file needs line");
    if (name === "lsp_outline" && !a.file === !a.symbol) throw Error("lsp_outline takes symbol or file (one of them)");
    const scope = scopePath(a.path);
    // B8: a mistyped path (`js/phyics`) filtered every row away and answered "0 references", which reads as dead code.
    if (scope && !fs.existsSync(path.join(lsp.root, scope))) throw Error(`path matches nothing: no file or directory ${scope} in the workspace`);
    const offset = a.offset || 0, limit = a.limit || (batch ? BATCH_MAX_ROWS : MAX_ROWS);
    const filesHint = a.files === undefined && (name === "lsp_references" || name === "lsp_callers");
    const more = (total, shown) => offset > 0 && offset >= total ? `\noffset ${offset} is past the last of ${total} rows`
      : total > offset + shown ? `\n… ${total - offset - shown} more (offset: ${offset + shown}${filesHint ? ", or files: true for per-file counts" : ""})` : "";
    let text;
    if (name === "lsp_symbols") {
      await prepare();
      const res = await lsp.symbols(a.query), lim = a.limit || (batch ? BATCH_MAX_ROWS : 30);
      // `const clamp = M4.clamp` is a symbol too: list declarations, then collapse aliases to a count.
      const rows = res.map(s => {
        const f = lsp.rel(s.location.uri), { line, character } = s.location.range.start;
        return { s, tag: lsp.tag(f, line, character), loc: `${f}:${line + 1}:${character + 1}` };
      });
      const shown = rows.filter(r => r.tag !== "alias"), aliases = rows.filter(r => r.tag === "alias");
      const exact = shown.filter(r => r.s.name === a.query), other = shown.filter(r => r.s.name !== a.query);
      const line = ({ s, loc, tag }) => `${s.name}  ${KIND[s.kind] || s.kind}${tag === "export" ? " (export)" : ""}  ${loc}${s.containerName ? `  (in ${s.containerName})` : ""}`;
      const all = [...exact.map(line), ...(exact.length && other.length ? [`— ${other.length} other name${other.length === 1 ? "" : "s"} matching "${a.query}":`] : []), ...other.map(line)];
      const page = all.slice(offset, offset + lim).join("\n") || (all.length
        ? `offset ${offset} is past the last of ${all.length} row${all.length === 1 ? "" : "s"} for ${a.query}`
        : aliases.length ? `no declaration matches ${a.query}` : `no symbol matches ${a.query}`);
      text = page
        + (all.length > offset + lim ? `\n… ${all.length - offset - lim} more (offset: ${offset + lim}; an exact name lists first)` : "")
        + (aliases.length ? `\n+ ${aliases.length} alias${aliases.length === 1 ? "" : "es"} (const x = Y.x / destructuring)${aliases.some(r => r.s.name === a.query) ? ` — ${aliases.filter(r => r.s.name === a.query).length} of ${a.query}` : ""}, e.g. ${aliases.slice(0, 3).map(r => r.loc).join(", ")}` : "");
    } else if (name === "lsp_diagnostics") {
      text = await lsp.diagnose(a.file, a.all);
    } else if (name === "lsp_outline") {
      text = await lsp.outline({ file: a.file, symbol: a.symbol, all: a.all, offset, limit, concise: a.format === "concise" }, prepare);
    } else if (name === "lsp_hover") {
      let { p, result, note } = await lsp.at(a, "textDocument/hover", {}, prepare);
      const bodyOf = r => { const c = r?.contents; return typeof c === "string" ? c : Array.isArray(c) ? c.map(x => x.value || x).join("\n") : c?.value; };
      const docless = b => !b || !b.replace(/```[\s\S]*?```/g, "").trim();
      let body = bodyOf(result), declAt = p && lsp.tag(p.file, p.line0, p.col0) === "def" ? { file: p.file, line0: p.line0 } : null;
      // A use site (or the export shorthand it resolves to) carries no JSDoc: one hop to the [def] and hover there.
      if (p && docless(body)) {
        const defs = [].concat((await lsp.request("textDocument/definition", { textDocument: { uri: lsp.uriOf(p.file) }, position: { line: p.line0, character: p.col0 } }).catch(() => null)) || []);
        await lsp.followExports(defs);
        const d = defs.map(l => l.targetUri ? { uri: l.targetUri, range: l.targetSelectionRange || l.targetRange } : l).find(l => lsp.tag(lsp.rel(l.uri), l.range.start.line, l.range.start.character) === "def");
        if (d) {
          declAt = { file: lsp.rel(d.uri), line0: d.range.start.line };
          lsp.ensureOpen(lsp.rel(d.uri));
          const there = bodyOf(await lsp.request("textDocument/hover", { textDocument: { uri: d.uri }, position: d.range.start }).catch(() => null));
          if (!docless(there)) { body = there; note = [note, `docs from ${lsp.rel(d.uri)}:${d.range.start.line + 1}`].filter(Boolean).join("; "); }
        }
      }
      // B7 (2026-11-20): this codebase documents with `//` blocks, which tsc's hover never shows. With no JSDoc, read the
      // contiguous `//` lines right above the declaration (and a trailing `// …` on it).
      if (declAt && docless(body)) {
        const comments = lsp.lineComments(declAt.file, declAt.line0);
        if (comments) { body = `${body ? `${body}\n` : ""}${comments}`; note = [note, `// comments at ${declAt.file}:${declAt.line0 + 1}`].filter(Boolean).join("; "); }
      }
      if (p && /:\s*null\s*(?:```|$)|\blet \w+: null\b|\bvar \w+: null\b/m.test(body || "")) {
        const widened = lsp.nullAssignments(p.file, p.line0, p.col0);
        if (widened) note = [note, `the checker shows the initial null; ${widened}`].filter(Boolean).join("; ");
      }
      text = `${body || "(no type information)"}${p ? `\nat ${lsp.row(p.file, p.line0, p.col0)}` : ""}${note && !body?.includes(note) ? `\n(${note})` : ""}`;
    } else {
      const isDef = name === "lsp_definition", callers = name === "lsp_callers";
      const method = isDef ? "textDocument/definition" : "textDocument/references";
      const extra = isDef ? {} : { context: { includeDeclaration: callers ? false : a.includeDeclaration !== false } };
      const at = await lsp.at(a, method, extra, prepare), { p } = at;
      const pos = l => `${l.file}:${l.line0 + 1}:${l.col0 + 1}`;
      // Several unrelated top-level symbols share the name (wrapS lives in many files):
      // list every declaration for a definition; references follow the first and say so.
      const many = at.top && at.top.length > 1;
      // `create`, `init`: one name, a hundred unrelated declarations. Following one of them is a guess.
      // A window.X head (TrackDefs: one push per circuit file) is one global, not a hundred same-named declarations (#7071).
      const windowHead = /text match: window\./.test(at.note || "");
      if (many && !isDef && !windowHead && at.top.length > AMBIGUOUS) throw Error(`${a.symbol} has ${at.top.length} separate top-level declarations (e.g. ${at.top.slice(0, 4).map(pos).join(", ")}): pass Head.member (e.g. Liveries.create) or file+line`);
      let result = many && isDef ? at.top.map(l => ({ uri: lsp.uriOf(l.file), range: { start: { line: l.line0, character: l.col0 } } })) : at.result;
      // References at an implementation declaration stop at the IIFE export
      // shorthand. Re-anchor callers on that public Head.member while keeping
      // the user's declaration position in the response header.
      if (callers && a.file && Array.isArray(result)) {
        const exported = result.map(l => {
          const loc = l.targetUri ? { uri: l.targetUri, range: l.targetSelectionRange || l.targetRange } : l;
          const f = lsp.rel(loc.uri), s = loc.range.start;
          return lsp.tag(f, s.line, s.character) === "export" ? lsp.exportedMemberAt(f, s.line, s.character) : null;
        }).find(Boolean);
        // MERGE, never replace: the declaration's own same-file uses (wrapS in
        // game.js) are not uses of the exported member. Rows dedupe below.
        if (exported) result = [...result, ...((await lsp.at({ symbol: exported }, method, extra, prepare).catch(() => null))?.result || [])];
      }
      if (Array.isArray(result) && (isDef || (!callers && a.includeDeclaration !== false)) && !at.note) await lsp.followExports(result);
      const notes = [at.note,
        many && isDef && `${at.top.length} separate top-level declarations named ${a.symbol}`,
        many && !isDef && !windowHead && `${at.top.length} declarations named ${a.symbol}; these are the one at ${pos(p)} (others: ${at.top.filter(l => pos(l) !== pos(p)).slice(0, 5).map(pos).join(", ")}; pass file+line)`].filter(Boolean);
      const head = { replace: (_, self) => `(${self}${notes.length ? "; " + notes.join("; ") : ""})` };   // built last: notes still grow below
      if (callers) {
        // Group the uses by enclosing function: who would an edit to this symbol touch?
        const locationKey = l => `${l.uri}\u0000${l.range.start.line}:${l.range.start.character}`;
        const normalized = (Array.isArray(result) ? result : []).map(l => l.targetUri ? { uri: l.targetUri, range: l.targetSelectionRange || l.targetRange } : l);
        const all = [...new Map(normalized.map(l => [locationKey(l), l])).values()];
        const tagOf = l => lsp.tag(lsp.rel(l.uri), l.range.start.line, l.range.start.character);
        // The same closure refs uses (def, export and alias rows, re-exports in both directions), so callers and
        // references agree whichever module names the member. A symbol query anchored at an outside use also hops
        // to the [def]: `callers Career.inCareer` said 21 functions while the declaration's position gave 37.
        const closure = await lsp.memberClosure(all, { seed: a.symbol && p ? p : null, includeDeclaration: false });
        if (closure.limited) notes.push("PARTIAL: alias traversal reached its maximum depth; more uses may exist");
        const locs = [...all, ...closure.rows];
        const reached = new Set(locs.map(locationKey));   // before the use filter: export and alias rows count as followed
        // Export and alias routes may reach the same use more than once.
        // Keep distinct columns on a line, and never count declarations as calls.
        const seen = new Set(), uses = locs.filter(l => {
          const key = locationKey(l);
          if (tagOf(l) !== "use" || seen.has(key)) return false;
          seen.add(key); return true;
        });
        locs.length = 0; locs.push(...uses);
        const parts = a.symbol?.split(".");
        if (parts?.length === 2) {
          const { rows: extraRows, others } = lsp.patternRows(...parts, scope);
          const fresh = extraRows.filter(l => tagOf(l) === "use" && !seen.has(locationKey(l)));
          for (const l of fresh) { seen.add(locationKey(l)); locs.push(l); }
          notes.push(...lsp.patternNote(...parts, others.filter(o => !reached.has(locationKey(o))), fresh.length));
        }
        const made = p ? lsp.factoryUses(p.file, p.line0, p.col0) : null;
        const scopedFactory = scope && made;
        if (made?.uses.length) {
          const fresh = made.uses.filter(l => !seen.has(locationKey(l)));
          for (const l of fresh) { seen.add(locationKey(l)); locs.push(l); }
          if (fresh.length) notes.push(lsp.factoryNote({ ...made, uses: fresh }));
        }
        if (p && !lsp.inProject(p.file)) {
          const own = locs.filter(l => lsp.rel(l.uri) === p.file);
          locs.length = 0; locs.push(...own);
          notes.push(lsp.partialNote(p.file, p.line0, p.col0, scope));
        }
        // Scoped factory queries rely on receiver matches. Unscoped queries
        // can still show labeled text hints for indirect or untyped callers.
        if (!scopedFactory && !locs.length && (a.symbol || p)) {
          const zero = lsp.zeroUseRows(a, p, scope);
          if (zero) { locs.push(...zero.uses); notes.push(zero.note); }
          else notes.push(...lsp.zeroUseNote(a, p, scope));
        }
        if (p) notes.push(...await lsp.outsideNote(a, p, scope));
        const unfiltered = locs.length;
        if (scope) {
          const scopedLocs = locs.filter(l => inScope(lsp.rel(l.uri), scope));
          locs.length = 0; locs.push(...scopedLocs);
          notes.push(`scope path "${scope}": ${locs.length} uses shown; ${unfiltered - locs.length} resolved uses outside scope`);
        }
        if (scopedFactory && !locs.length) notes.push(lsp.factoryNote({ ...scopedFactory, uses: [] }));
        const groups = new Map();
        for (const l of locs) {
          const f = lsp.rel(l.uri), owner = lsp.lexicalOwner(f, l.range.start.line, l.range.start.character), w = `${owner.label}${l.via ? ` (via ${l.via})` : ""}`, k = `${f}\u0000${owner.key}${l.via ? `\u0000${l.via}` : ""}`;
          if (!groups.has(k)) groups.set(k, { f, w, lines: [], calls: 0 });
          groups.get(k).lines.push(l.range.start.line + 1);
          groups.get(k).calls += lsp.useKind(f, l.range.start.line, l.range.start.character) === "call";
        }
        const rows = [...groups.values()].sort((x, y) => x.f.localeCompare(y.f) || x.lines[0] - y.lines[0])
          .map(g => { const u = [...new Set(g.lines)]; return `${g.f}:${g.lines[0]}  ${g.w}  ×${g.lines.length}${g.calls !== g.lines.length ? ` (${g.calls} call${g.calls === 1 ? "" : "s"})` : ""}${g.lines.length > 1 ? `  (line${u.length === 1 ? "" : "s"} ${u.slice(0, 12).join(", ")}${u.length > 12 ? ", …" : ""})` : ""}`; });
        const files = new Set([...groups.values()].map(g => g.f)).size;
        const summary = new Map();
        if (a.files) for (const g of groups.values()) {
          const entry = summary.get(g.f) || { uses: 0, functions: 0 };
          entry.uses += g.lines.length; entry.functions++; summary.set(g.f, entry);
        }
        const fileEntries = [...summary].sort(([a], [b]) => a.localeCompare(b));
        const rendered = a.files
          ? (offset > 0 && offset >= fileEntries.length ? `offset ${offset} is past the last of ${fileEntries.length} rows`
            : (page => page.map(([f, n]) => `${f} ${n.uses} use${n.uses === 1 ? "" : "s"} in ${n.functions} function${n.functions === 1 ? "" : "s"}`).join("\n") + more(fileEntries.length, page.length))(fileEntries.slice(offset, offset + limit)))
          : `${rows.slice(offset, offset + limit).join("\n")}${more(rows.length, Math.min(limit, Math.max(0, rows.length - offset)))}`;
        const calls = [...groups.values()].reduce((n, g) => n + g.calls, 0);
        text = `${locs.length} use${locs.length === 1 ? "" : "s"}${calls !== locs.length ? ` (${calls} call${calls === 1 ? "" : "s"})` : ""} in ${groups.size} function${groups.size === 1 ? "" : "s"} across ${files} file${files === 1 ? "" : "s"} ${head.replace("%SELF%", `query at ${p ? pos(p) : "—"}`)}\n${rendered}`;
      } else {
        let resolved = result;
        // The closure runs over the WHOLE answer, then the scope filters it: a member reached only through another
        // module's re-export still counts inside the scope.
        // A repeated `var X` IIFE global (a real module beside its session-stub.js placeholder) is a text match on the
        // head only: its def rows are real code, and their own-file calls were dropped without the closure (B2).
        if (!isDef && Array.isArray(resolved) && !(at.note && /text match/.test(at.note) && !/repeated top-level var/.test(at.note))) {
          const closure = await lsp.memberClosure(resolved, { seed: a.symbol && p ? p : null, includeDeclaration: a.includeDeclaration !== false });
          if (closure.limited) notes.push("PARTIAL: alias traversal reached its maximum depth; more references may exist");
          if (closure.rows.length) resolved = [...resolved, ...closure.rows];
        }
        const outside = !isDef && p && !lsp.inProject(p.file);
        if (outside) {
          const list = Array.isArray(resolved) ? resolved : resolved ? [resolved] : [];
          resolved = list.filter(l => lsp.rel(l.targetUri || l.uri) === p.file);
          notes.push(lsp.partialNote(p.file, p.line0, p.col0, scope));
        }
        if (scope) {
          const list = Array.isArray(resolved) ? resolved : resolved ? [resolved] : [], unfiltered = list.length;
          resolved = list.filter(l => inScope(lsp.rel(l.targetUri || l.uri), scope));
          notes.push(`scope path "${scope}": ${resolved.length} of ${unfiltered} resolved ${isDef ? "definitions" : "references"}`);
        }
        const made = !isDef && p && !outside ? lsp.factoryUses(p.file, p.line0, p.col0) : null;
        const scopedFactory = scope && made;
        if (made?.uses.length) {
          const list = Array.isArray(resolved) ? resolved : resolved ? [resolved] : [], key = l => `${l.targetUri || l.uri}\u0000${(l.targetSelectionRange || l.range).start.line}:${(l.targetSelectionRange || l.range).start.character}`;
          const have = new Set(list.map(key)), fresh = made.uses.filter(l => !have.has(key(l)) && (!scope || inScope(lsp.rel(l.uri), scope)));
          if (fresh.length) { resolved = [...list, ...fresh]; notes.push(lsp.factoryNote({ ...made, uses: fresh })); }
        }
        const parts = a.symbol?.split(".");
        if (!isDef && parts?.length === 2) {
          const { rows: extraRows, others } = lsp.patternRows(...parts, scope), list = Array.isArray(resolved) ? resolved : resolved ? [resolved] : [];
          const key = l => `${l.targetUri || l.uri}\u0000${(l.targetSelectionRange || l.range).start.line}:${(l.targetSelectionRange || l.range).start.character}`, have = new Set(list.map(key));
          const fresh = extraRows.filter(l => !have.has(key(l)) && (have.add(key(l)), true) && (!scope || inScope(lsp.rel(l.uri), scope)));
          if (fresh.length) resolved = [...list, ...fresh];
          notes.push(...lsp.patternNote(...parts, others.filter(o => !have.has(key(o))), fresh.length));
        }
        if (!isDef && p && !scopedFactory) {
          const list = Array.isArray(resolved) ? resolved : resolved ? [resolved] : [];
          const uses = list.filter(l => { const u = l.targetUri || l.uri, s = (l.targetSelectionRange || l.range).start; return lsp.tag(lsp.rel(u), s.line, s.character) === "use"; });
          const zero = !uses.length ? lsp.zeroUseRows(a, p, scope) : null;
          if (zero) {
            const key = l => `${l.targetUri || l.uri}\u0000${(l.targetSelectionRange || l.range).start.line}:${(l.targetSelectionRange || l.range).start.character}`, have = new Set(list.map(key));
            const fresh = zero.uses.filter(l => !have.has(key(l)) && (!scope || inScope(lsp.rel(l.uri), scope)));
            if (fresh.length) { resolved = [...list, ...fresh]; notes.push(zero.note); }
          }
        }
        const r = await lsp.locRows(resolved, { limit, offset, declFirst: isDef, where: !isDef, concise: a.format === "concise", render: !a.files });
        if (!isDef && p && !r.tags.includes("use")) {
          if (!scopedFactory) notes.push(...lsp.zeroUseNote(a, p, scope));
          else if (!scopedFactory.uses.some(l => inScope(lsp.rel(l.uri), scope))) notes.push(lsp.factoryNote({ ...scopedFactory, uses: [] }));
        }
        const summary = a.files
          ? (offset > 0 && offset >= r.byFile.length ? `\noffset ${offset} is past the last of ${r.byFile.length} rows`
            : (page => `\n${page.map(([f, n]) => `${f} ${n}`).join("\n")}${more(r.byFile.length, page.length)}`)(r.byFile.slice(offset, offset + limit)))
          : !isDef && r.total > 40 ? `\nby file: ${r.byFile.slice(0, 8).map(([f, n]) => `${f} ${n}`).join(", ")}${r.byFile.length > 8 ? `, … ${r.byFile.length - 8} more files` : ""}` : "";
        const self = isDef && r.total === 1 && p && r.rows[0].startsWith(`${pos(p)} `);
        if (!r.total && a.file && p && !scopedFactory && (!scope || !result?.length)) {
          const ln = lsp.textLines(p.file)[p.line0] || "", w = /[\w$]+/.exec(ln.slice(p.col0))?.[0];
          notes.push(/^[\w$]/.test(ln[p.col0] || "") ? `nothing resolvable at ${pos(p)} ("${w}")` : `${pos(p)} is not on a name (column ${p.col0 + 1} of "${ln.trim().slice(0, 60)}"); point the column at the symbol`);
        }
        if (!isDef && p) notes.push(...await lsp.outsideNote(a, p, scope));
        const viaAlias = r.list.filter(l => l.via).length;
        if (viaAlias) notes.push(`${viaAlias} of them through a destructure or alias (\`const { x } = Head\`, \`const K = Head\`) — grep would not count those`);
        const extraRows = isDef ? r.tags.filter(t => t !== "def").length : 0, defs = r.total - extraRows;
        const count = isDef && extraRows && defs ? `${defs} definition${defs === 1 ? "" : "s"} (+${extraRows} export/alias row${extraRows === 1 ? "" : "s"})` : `${r.total} ${isDef ? "definition" : "reference"}${r.total === 1 ? "" : "s"}`;
        // A symbol query anchors at a USE; never let that position read as the answer.
        const defAt = r.tags.indexOf("def"), defLoc = defAt >= 0 && r.list[defAt], anchorTag = p && lsp.tag(p.file, p.line0, p.col0);
        const anchor = self || (a.symbol && anchorTag === "def") ? "at the declaration"
          : !a.symbol || !p ? `query at ${p ? pos(p) : "—"}`
          : `${a.symbol} resolved from a use at ${pos(p)}${defLoc ? `; declared at ${lsp.rel(defLoc.uri)}:${defLoc.range.start.line + 1}:${defLoc.range.start.character + 1}` : ""}`;
        text = `${count}${!isDef ? ` in ${r.files} file${r.files === 1 ? "" : "s"}` : ""} ${head.replace("%SELF%", anchor)}${summary}${a.files ? "" : `\n${r.rows.join("\n")}${more(r.total, r.rows.length)}`}`;
        if (isDef && a.body) {
          const d = r.list.find(l => lsp.tag(lsp.rel(l.uri), l.range.start.line, l.range.start.character) === "def") || r.list[0];
          const src = d && await lsp.bodyAt(lsp.rel(d.uri), d.range.start, a.maxLines || BODY_LINES);
          text += src ? `\n\n${lsp.rel(d.uri)}:\n${src}` : "\n\n(no declaration body found)";
        }
      }
    }
    return { content: [{ type: "text", text }], isError: false };
  } catch (e) {
    return { content: [{ type: "text", text: String(e.message || e).slice(0, 2000) }], isError: true };
  } finally { if (!batch && name !== "lsp_script_edges") lsp.armIdle?.(); }
}

export async function handleRpc(lsp, msg) {
  return handleStdioRpc(msg, {
    invalidRequest: "Invalid JSON-RPC request",
    methodNotFound: "Method not found",
    order: "fold",
    async respond({ method, params, result, error }) {
      if (method === "initialize" && (params?.protocolVersion !== undefined && typeof params.protocolVersion !== "string")) return error(-32602, "protocolVersion must be a string");
      if (method === "initialize") return result({ protocolVersion: ["2024-11-05", "2025-03-26", "2025-06-18"].includes(params?.protocolVersion) ? params.protocolVersion : "2025-06-18", capabilities: { tools: {} },
        serverInfo: { name: "apex-lsp", version: "0.1.0" },
        instructions: "TypeScript-checker code intelligence for js/ (script-global IIFEs). Prefer lsp {op: definition | references | callers | outline | symbols | hover} over grep for a named symbol: `Name`, `Head.member` or `G.member`; lsp_diagnostics after an edit. Rows are tagged [def|export|alias|use]. ONE-based positions. First call ~1-2 s (project load), then tens of ms; tsc exits after 10 idle minutes and restarts on demand." });
      if (method === "ping") return result({});
      if (method === "tools/list") return result({ tools: LISTED_TOOLS });
      if (method === "tools/call") {
        if (!params || typeof params.name !== "string" || (params.arguments !== undefined && (!params.arguments || typeof params.arguments !== "object" || Array.isArray(params.arguments)))) return error(-32602, "tools/call needs name and object arguments");
        return result(await callTool(lsp, params.name, params.arguments ?? {}));
      }
    },
  });
}

// A long-lived server keeps the code it started with. After a pull, a sync or an edit of the tool, answers came
// from the old code with no sign (2026-11-20: one session's server missed every fix on its own branch). Say so.
const SELF_FILES = ["tools/mcp/lsp-mcp.mjs", "tools/mcp/member-check.mjs", "tools/gen/gen-shell.mjs",
  "tools/mcp/lsp-script-edges.mjs", "tools/check/scan-globals.mjs"].map(f => path.join(ROOT, f));
const mtimeOf = f => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
const STARTED = SELF_FILES.map(mtimeOf);
export function staleNote(r, now = SELF_FILES.map(mtimeOf)) {
  const changed = SELF_FILES.filter((f, i) => i < now.length && now[i] !== STARTED[i]);
  const text = r?.result?.content?.[0];
  if (!changed.length || !text || typeof text.text !== "string") return r;
  text.text += `\n(apex-lsp: ${changed.map(f => path.relative(ROOT, f)).join(", ")} changed since this server started; this answer comes from the old code. Restart the MCP server, or run node tools/mcp/lsp-mcp.mjs for the current code.)`;
  return r;
}

export async function serve() {
  const lsp = new Lsp();
  for (const s of ["SIGINT", "SIGTERM"]) process.once(s, () => { lsp.stop(); process.exit(0); });
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const edgeCalls = new Set();
  let chain = Promise.resolve();   // one LSP conversation: queries run in order
  for await (const line of input) {
    if (!line.trim()) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { process.stdout.write(JSON.stringify(rpcError(null, -32700, "Invalid JSON")) + "\n"); continue; }
    const write = r => { if (r) process.stdout.write(JSON.stringify(staleNote(r)) + "\n"); };
    const fail = e => process.stderr.write(`apex-lsp: ${e.message}\n`);
    // Metadata and disk-only edges never see the compiler's open documents.
    if (msg?.method !== "tools/call") { handleRpc(lsp, msg).then(write).catch(fail); continue; }
    if (msg.params?.name === "lsp_script_edges" || (msg.params?.name === "lsp" && msg.params.arguments?.op === "edges")) {
      const call = handleRpc(lsp, msg).then(write).catch(fail);
      edgeCalls.add(call);
      void call.then(() => edgeCalls.delete(call));
      continue;
    }
    chain = chain.then(() => handleRpc(lsp, msg)).then(write).catch(fail);
  }
  await Promise.all([chain, ...edgeCalls]); lsp.stop();
}

const CLI = { def: "lsp_definition", refs: "lsp_references", callers: "lsp_callers", outline: "lsp_outline", sym: "lsp_symbols", hover: "lsp_hover", diag: "lsp_diagnostics", edges: "lsp_script_edges" };
const CLI_FLAGS = new Set(["--no-decl", "--files", "--concise", "--body", "--all", "--dependents"]);
const CLI_VALUE_FLAGS = ["--kind", "--limit", "--offset", "--max-lines", "--path"];
async function cli([cmd, target, ...rest]) {
  const name = CLI[cmd];
  if (!name || !target) {
    process.stdout.write([
      "node tools/mcp/lsp-mcp.mjs [serve | --list-tools]",
      "  def|refs|callers|hover <Name | Head.member | file:line[:col]>   flags: --body --max-lines=N (def), --no-decl (refs), --files (refs/callers), --path=FILE_OR_DIR (def/refs/callers), --concise, --limit=N --offset=N",
      "  outline <Global | file.js> [--all] [--concise]     sym <query> [--limit=N]     diag <file.js> [--all]",
      "  edges <file.js> [--dependents] [--kind=KIND] [--limit=N --offset=N]",
    ].join("\n") + "\n");
    return cmd === "--help" ? 0 : 2;
  }
  // A dropped flag still ran the query and exited 0, so a typo looked like a narrowed answer (#10980).
  const unknown = rest.find(x => x.startsWith("--") && !CLI_FLAGS.has(x) && !CLI_VALUE_FLAGS.some(p => x.startsWith(`${p}=`)));
  if (unknown) { process.stderr.write(`apex-lsp: unknown flag ${unknown} for ${cmd} (run with --help)\n`); return 2; }
  // Any `path:line[:col]` is a position (the tool call then names an unsupported language plainly), and .mjs/.cjs
  // and .mts/.cts files are files: `def <file>.mjs:<line>` used to fail as "symbol must be Name or Head.member".
  const pos = /^(.+\.[A-Za-z]+):(\d+)(?::(\d+))?$/.exec(target), file = /\.[cm]?[jt]s$/.test(target);
  const args = name === "lsp_symbols" ? { query: target } : ["lsp_diagnostics", "lsp_script_edges"].includes(name) ? { file: target }
    : name === "lsp_outline" ? (file ? { file: target } : { symbol: target })
    : pos ? { file: pos[1], line: +pos[2], ...(pos[3] ? { column: +pos[3] } : {}) } : { symbol: target };
  const flag = f => rest.includes(f), num = f => { const v = rest.find(x => x.startsWith(`${f}=`)); return v ? +v.slice(f.length + 1) : undefined; };
  if (flag("--no-decl")) args.includeDeclaration = false;
  if (flag("--files")) args.files = true;
  if (flag("--concise")) args.format = "concise";
  if (flag("--body")) args.body = true;
  if (flag("--all")) args.all = true;
  if (flag("--dependents")) args.direction = "dependents";
  const kind = rest.find(x => x.startsWith("--kind="));
  if (kind) args.kind = kind.slice(7);
  for (const [f, k] of [["--limit", "limit"], ["--offset", "offset"], ["--max-lines", "maxLines"]]) if (num(f) !== undefined) args[k] = num(f);
  const pathFlag = rest.find(x => x.startsWith("--path="));
  if (pathFlag) args.path = pathFlag.slice(7);
  const lsp = new Lsp();
  try { const r = await callTool(lsp, name, args); process.stdout.write(r.content[0].text + "\n"); return r.isError ? 1 : 0; }
  finally { lsp.stop(); }
}

if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv[0] === "--list-tools") process.stdout.write(JSON.stringify(LISTED_TOOLS, null, 2) + "\n");
  else if (argv[0] === "--install-cloud-cwd-shim") {
    try {
      const r = installCloudCwdShim();
      process.stdout.write(`cloud-cwd-shim: ${r.written.length} script(s) under ${r.shimDir}\n`);
    } catch (e) {
      process.stderr.write(`cloud-cwd-shim: ${e.message}\n`);
      process.exitCode = 1;
    }
  }
  else if (!argv.length || argv[0] === "serve") serve().catch(e => { process.stderr.write(e.message + "\n"); process.exitCode = 1; });
  else cli(argv).then(c => { process.exitCode = c; });
}

#!/usr/bin/env node
/**
 * codex-login.mjs — start a Codex CLI device-auth sign-in in the background and
 * print only the link and one-time code a human needs, so no agent fishes them
 * out of raw CLI output by hand.
 * @doc Codex CLI device-auth helper: background login, prints only URL + code; --status, --deps (exporter websockets).
 * @skill steward
 *
 *   node tools/env/codex-login.mjs            # install CLI if missing, start device auth, print URL + code
 *   node tools/env/codex-login.mjs --force    # same, even when `codex login status` already says signed in
 *   node tools/env/codex-login.mjs --status   # `codex login status` (emails masked), its exit code
 *   node tools/env/codex-login.mjs --deps     # ensure websockets>=15,<17 for tools/env/codex-cloud-history.py
 *
 * Default mode does nothing when `codex login status` already exits 0. Else it
 * starts `codex login --device-auth` detached (the CLI keeps polling until the
 * code is entered), logs to artifacts/logs/codex-login.log (git-ignored), and
 * prints exactly two stdout lines: the URL, then the one-time code (15-minute
 * expiry). Hand those two lines to Bryce; `--status` confirms the sign-in.
 * Progress goes to stderr; failures are fixed reasons, never raw CLI text.
 * Never paste tokens anywhere.
 *
 * parseDeviceAuth() matches Codex CLI 0.178 output and is unit-tested offline
 * (tests/unit/codex-login.test.mjs). A CLI that rewords it fails with "no URL
 * and code" and leaves the log for inspection.
 *
 * Codex CLI 0.178 has no `codex cloud` subcommands: hosted Cloud threads are read
 * by the history exporter tools/env/codex-cloud-history.py (`--deps` installs its
 * Python dependency); see docs/notes/CODEX-CLOUD-HISTORY-EXPORT.md.
 */
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const LOG = path.join(ROOT, "artifacts/logs/codex-login.log");
export const WEBSOCKETS_SPEC = "websockets>=15,<17";

const USAGE = `usage: node tools/env/codex-login.mjs [--force] [--timeout=<s>] | --status | --deps
  default   install @openai/codex if missing, start \`codex login --device-auth\` in the
            background (log: artifacts/logs/codex-login.log), print the URL and one-time code
  --force   start device auth even when already signed in
  --status  run \`codex login status\` (emails masked)
  --deps    ensure python ${WEBSOCKETS_SPEC} for tools/env/codex-cloud-history.py`;

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;

/** Remove ANSI colour / OSC sequences and carriage returns. */
export function stripAnsi(text) {
  return String(text).replace(ANSI, "").replace(/\r/g, "");
}

const CODE = /^[A-Z0-9]{3,}(?:-[A-Z0-9]{3,})+$/;
const URL_RE = /https:\/\/[^\s<>"'`]+/;

/**
 * Parse `codex login --device-auth` output (pure; tested offline).
 * Returns { url, code, ready, done, error }: `ready` when both the URL and the
 * one-time code are present, `done` on a successful sign-in, `error` a fixed
 * reason string when the CLI reported a failure (never the raw text).
 */
export function parseDeviceAuth(raw) {
  const lines = stripAnsi(raw).split("\n").map((l) => l.trim());
  let url = null;
  let code = null;
  const linkAt = lines.findIndex((l) => /open this link/i.test(l));
  for (let i = linkAt < 0 ? 0 : linkAt; i < lines.length && !url; i++) {
    const m = lines[i].match(URL_RE);
    if (m) url = m[0].replace(/[.,;:)\]]+$/, "");
  }
  const codeAt = lines.findIndex((l) => /one-time code/i.test(l));
  if (codeAt >= 0) {
    // The code is the first code-shaped line after the prompt (it may share the prompt's line).
    const tail = lines[codeAt].split(/one-time code/i)[1] ?? "";
    const inline = tail.split(/\s+/).find((t) => CODE.test(t));
    code = inline ?? lines.slice(codeAt + 1).find((l) => CODE.test(l)) ?? null;
  }
  const text = lines.join("\n");
  const done = /successfully logged in/i.test(text);
  let error = null;
  if (!done) {
    if (/device code (?:login|auth\w*) is not enabled|not enabled for device/i.test(text)) error = "device_auth_not_enabled";
    else if (/\bexpired\b|timed out/i.test(text)) error = "code_expired";
    else if (/^error\b|login failed|failed to (?:request|start)/im.test(text)) error = "login_failed";
  }
  return { url, code, ready: Boolean(url && code), done, error };
}

/** Mask anything email-shaped so status output can be pasted into a PR or log. */
export function maskEmails(text) {
  return String(text).replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<email>");
}

/** Parse CLI flags; throws on an unknown one. */
export function parseArgs(argv) {
  const opts = { mode: "login", force: false, timeout: 60 };
  for (const a of argv) {
    if (a === "--status") opts.mode = "status";
    else if (a === "--deps") opts.mode = "deps";
    else if (a === "--force") opts.force = true;
    else if (a === "--help" || a === "-h") opts.mode = "help";
    else if (/^--timeout=\d+$/.test(a)) opts.timeout = Number(a.split("=")[1]);
    else throw new Error(`unknown argument: ${a}`);
  }
  return opts;
}

/** True when a `websockets.__version__` string satisfies >=15,<17. */
export function websocketsOk(version) {
  const major = Number(String(version ?? "").trim().split(".")[0]);
  return Number.isInteger(major) && major >= 15 && major < 17;
}

const err = (msg) => process.stderr.write(`codex-login: ${msg}\n`);
const has = (cmd) => spawnSync("sh", ["-c", `command -v ${cmd}`], { stdio: "ignore" }).status === 0;

function ensureCli() {
  if (has("codex")) return true;
  err("codex CLI missing: npm i -g @openai/codex");
  const r = spawnSync("npm", ["i", "-g", "@openai/codex"], { stdio: ["ignore", "ignore", "inherit"] });
  if (r.status !== 0 || !has("codex")) { err("install failed"); return false; }
  return true;
}

function status() {
  if (!ensureCli()) return 1;
  const r = spawnSync("codex", ["login", "status"], { encoding: "utf8" });
  const out = maskEmails(stripAnsi(`${r.stdout ?? ""}${r.stderr ?? ""}`)).trim();
  if (out) process.stdout.write(out + "\n");
  return r.status ?? 1;
}

function deps() {
  const probe = () => spawnSync("python3", ["-c", "import websockets; print(websockets.__version__)"], { encoding: "utf8" });
  let r = probe();
  if (r.status === 0 && websocketsOk(r.stdout)) { process.stdout.write(`websockets ${r.stdout.trim()} ok\n`); return 0; }
  err(`installing python ${WEBSOCKETS_SPEC}`);
  const pip = (extra) => spawnSync("python3", ["-m", "pip", "install", "--quiet", ...extra, WEBSOCKETS_SPEC], { stdio: ["ignore", "ignore", "inherit"] });
  if (pip([]).status !== 0) pip(["--break-system-packages"]); // PEP 668 boxes
  r = probe();
  if (r.status === 0 && websocketsOk(r.stdout)) { process.stdout.write(`websockets ${r.stdout.trim()} ok\n`); return 0; }
  err("websockets still missing or out of range");
  return 1;
}

async function login(opts) {
  if (!ensureCli()) return 1;
  if (!opts.force && spawnSync("codex", ["login", "status"], { stdio: "ignore" }).status === 0) {
    err("already signed in (codex login status exits 0); --force starts a new device auth");
    return 0;
  }
  fs.mkdirSync(path.dirname(LOG), { recursive: true });
  const fd = fs.openSync(LOG, "w", 0o600);
  const child = spawn("codex", ["login", "--device-auth"], { detached: true, stdio: ["ignore", fd, fd] });
  fs.closeSync(fd);
  let exited = null;
  child.on("exit", (c) => { exited = c ?? 1; });
  child.unref();
  err(`device auth pid ${child.pid}, log ${path.relative(ROOT, LOG)}`);
  const deadline = Date.now() + opts.timeout * 1000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 400));
    const p = parseDeviceAuth(fs.readFileSync(LOG, "utf8"));
    if (p.ready) {
      process.stdout.write(`${p.url}\n${p.code}\n`);
      return 0;
    }
    if (p.done) { err("signed in"); return 0; }
    if (p.error || exited !== null) { err(`failed: ${p.error ?? `exit ${exited}`} (see the log)`); return 1; }
  }
  err(`no URL and code within ${opts.timeout}s (see the log); pid ${child.pid} still running`);
  return 1;
}

async function main() {
  let opts;
  try { opts = parseArgs(process.argv.slice(2)); } catch (e) { err(e.message); process.stderr.write(USAGE + "\n"); return 2; }
  if (opts.mode === "help") { process.stdout.write(USAGE + "\n"); return 0; }
  if (opts.mode === "status") return status();
  if (opts.mode === "deps") return deps();
  return login(opts);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => process.exit(code));
}

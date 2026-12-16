#!/usr/bin/env node
/**
 * drive-login.mjs — sign gcloud in with Google Drive access from a headless cloud container, in two calls.
 * @doc Two-step gcloud Drive sign-in for a headless container: prints the sign-in URL, then takes the pasted code.
 * @skill check-changes
 *
 *   node tools/env/drive-login.mjs                 # start: prints ONLY the Google sign-in URL
 *   node tools/env/drive-login.mjs --code <code>   # paste the verification code; confirms a signed-in account
 *   node tools/env/drive-login.mjs --status        # signed in? real token? login pending? (exit 0 = ready)
 *   node tools/env/drive-login.mjs --cancel        # stop a pending login this tool started
 *
 * How: `gcloud auth login --enable-gdrive-access --no-launch-browser` runs detached with stdin on a fifo this
 * tool opened read-write (so the fifo never sees EOF between the two calls). The code is written to that fifo.
 * State lives under artifacts/ (never /tmp): the fifo and pid in artifacts/tmp/drive-login/, the gcloud log in
 * artifacts/logs/drive-login.log. Nothing here prints a token, the code, or an account email.
 *
 * SCOPE: `--enable-gdrive-access` grants the FULL `https://www.googleapis.com/auth/drive` scope, so the refresh
 * token gcloud stores (~/.config/gcloud) can read, change and delete EVERY file in the account's Drive, not only
 * what drive-upload.mjs creates. gcloud has no `drive.file` (app-created files only) option. The owner accepted
 * this trade-off on 2026-12-16. Revoke after use: `gcloud auth revoke`, or the account's third-party access page.
 *
 * GOTCHA: the cloud env sets CLOUDSDK_AUTH_ACCESS_TOKEN to a proxy placeholder, so a plain
 * `gcloud auth print-access-token` returns the placeholder and Drive answers 401. Every gcloud call here drops
 * the variable (`gcloudEnv()`; by hand: `env -u CLOUDSDK_AUTH_ACCESS_TOKEN gcloud auth print-access-token`), and
 * `isPlaceholderToken()` refuses anything short or `prox`-prefixed rather than sending it.
 *
 * Use: Bryce opens the printed URL, signs in, and pastes back the code Google shows; the session runs `--code`.
 * A second start while one is pending reprints the same URL. The code is single use and expires in minutes: a
 * failed `--code` means start again. The gcloud log (gitignored) names the account: never paste it into a PR.
 * Upload: tools/env/drive-upload.mjs. Tests: tests/unit/drive-upload.test.mjs (no network).
 */
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { exitIfHelp } from "../lib/cli-args.mjs";
import { isMain } from "../lib/is-main.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const STATE_DIR = path.join(ROOT, "artifacts/tmp/drive-login");
export const FIFO = path.join(STATE_DIR, "code.fifo");
export const PID_FILE = path.join(STATE_DIR, "gcloud.pid");
export const LOG = path.join(ROOT, "artifacts/logs/drive-login.log");

export const USAGE = `usage: node tools/env/drive-login.mjs [--code <code> | --status | --cancel]
  (no flag)      start gcloud Drive sign-in in the background; prints only the sign-in URL
  --code <code>  write the pasted verification code to the waiting login; confirm the account
  --status       report signed-in state, token validity, pending login (exit 0 = ready to upload)
  --cancel       stop the pending login this tool started
  Grants the FULL Drive scope (auth/drive: read, change, delete all Drive files); gcloud has no drive.file
  option. Owner-accepted 2026-12-16; revoke with gcloud auth revoke.
  Token, code and account email are never printed. Then: node tools/env/drive-upload.mjs --help`;

/** Parse argv into { mode, code }. Throws an Error with a one-line message on bad input. */
export function parseLoginArgs(argv) {
  const out = { mode: "start", code: null };
  const set = (m) => {
    if (out.mode !== "start") throw new Error(`pick one of --code, --status, --cancel\n${USAGE}`);
    out.mode = m;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--status") set("status");
    else if (a === "--cancel") set("cancel");
    else if (a === "--code" || a.startsWith("--code=")) {
      set("code");
      const v = a === "--code" ? argv[++i] : a.slice("--code=".length);
      if (!v || v.startsWith("--")) throw new Error("--code needs the verification code from the browser");
      out.code = v.trim();
    } else throw new Error(`unknown argument: ${a}\n${USAGE}`);
  }
  if (out.code !== null && !/^[\x21-\x7e]+$/.test(out.code)) {
    throw new Error("--code: the verification code is one printable token with no spaces");
  }
  return out;
}

/** The Google sign-in URL gcloud printed, or null. Takes the last one, so a re-run in the same log wins. */
export function extractLoginUrl(log) {
  const hits = String(log || "").match(/https:\/\/accounts\.google\.com\/o\/oauth2\/auth\?[^\s"'<>]+/g);
  return hits ? hits[hits.length - 1] : null;
}

/** True when `token` cannot be a real Google access token: empty, the proxy placeholder ("prox…"), or too short. */
export function isPlaceholderToken(token) {
  const t = String(token || "").trim();
  return t.length < 32 || /^prox/i.test(t) || /\s/.test(t);
}

/** process.env minus the proxy placeholder token, so gcloud uses its own stored credential. */
export function gcloudEnv(env = process.env) {
  const out = { ...env };
  delete out.CLOUDSDK_AUTH_ACCESS_TOKEN;
  return out;
}

/** A real access token from the signed-in gcloud account. Throws (without the token) when there is none. */
export function accessToken() {
  const r = spawnSync("gcloud", ["auth", "print-access-token"], { env: gcloudEnv(), encoding: "utf8" });
  if (r.error) throw new Error(`gcloud not runnable: ${r.error.code || r.error.message}`);
  const tok = (r.stdout || "").trim();
  if (r.status !== 0 || isPlaceholderToken(tok)) {
    throw new Error("no real gcloud access token: run `node tools/env/drive-login.mjs` first");
  }
  return tok;
}

/** Number of ACTIVE gcloud accounts (the account names are read, counted, never printed). */
export function activeAccounts() {
  const r = spawnSync("gcloud", ["auth", "list", "--filter=status:ACTIVE", "--format=value(account)"],
    { env: gcloudEnv(), encoding: "utf8" });
  if (r.status !== 0) return 0;
  return (r.stdout || "").split("\n").filter((l) => l.trim()).length;
}

export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
}

function pendingPid() {
  try {
    const pid = Number(fs.readFileSync(PID_FILE, "utf8").trim());
    return pidAlive(pid) ? pid : null;
  } catch { return null; }
}

function cleanup() {
  for (const f of [FIFO, PID_FILE]) fs.rmSync(f, { force: true });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readLog = () => { try { return fs.readFileSync(LOG, "utf8"); } catch { return ""; } };

async function waitForUrl(pid, ms = 60000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const url = extractLoginUrl(readLog());
    if (url) return url;
    if (!pidAlive(pid)) break;
    await sleep(250);
  }
  return null;
}

async function cmdStart() {
  const running = pendingPid();
  if (running) {
    const url = extractLoginUrl(readLog());
    if (url) { console.log(url); return 0; }
    console.error(`a login is pending (pid ${running}) with no URL yet; --cancel it or wait`);
    return 1;
  }
  cleanup();
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(LOG), { recursive: true });
  const mk = spawnSync("mkfifo", ["-m", "600", FIFO]);
  if (mk.status !== 0) { console.error("mkfifo failed"); return 1; }
  // O_RDWR on a fifo never blocks on Linux; the child inherits the fd and holds the fifo open,
  // so writing the code later finds a reader and gcloud never reads EOF in between.
  const stdin = fs.openSync(FIFO, "r+");
  const log = fs.openSync(LOG, "w", 0o600);
  const child = spawn("gcloud", ["auth", "login", "--enable-gdrive-access", "--no-launch-browser"], {
    env: gcloudEnv(), stdio: [stdin, log, log], detached: true,
  });
  const spawnErr = await new Promise((resolve) => {
    child.once("error", resolve);
    child.once("spawn", () => resolve(null));
  });
  fs.closeSync(stdin);
  fs.closeSync(log);
  if (spawnErr) { cleanup(); console.error(`gcloud not runnable: ${spawnErr.code || spawnErr.message}`); return 1; }
  fs.writeFileSync(PID_FILE, `${child.pid}\n`);
  child.unref();
  const url = await waitForUrl(child.pid);
  if (!url) {
    console.error(`no sign-in URL from gcloud; see ${path.relative(ROOT, LOG)}`);
    return 1;
  }
  console.log(url);
  return 0;
}

async function cmdCode(code) {
  const pid = pendingPid();
  if (!pid) { console.error("no pending login: run `node tools/env/drive-login.mjs` first"); return 1; }
  let fd;
  try {
    // NONBLOCK: with no reader the open fails (ENXIO) instead of hanging forever.
    fd = fs.openSync(FIFO, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK);
  } catch (e) {
    console.error(`cannot reach the pending login (${e.code}); run --cancel, then start again`);
    return 1;
  }
  fs.writeSync(fd, `${code}\n`);
  fs.closeSync(fd);
  const until = Date.now() + 90000;
  while (pidAlive(pid) && Date.now() < until) await sleep(250);
  if (pidAlive(pid)) {
    console.error(`gcloud still running after 90 s; see ${path.relative(ROOT, LOG)}`);
    return 1;
  }
  cleanup();
  const n = activeAccounts();
  if (!n) {
    console.error(`sign-in did not complete (wrong or expired code?); see ${path.relative(ROOT, LOG)}, then start again`);
    return 1;
  }
  try { accessToken(); } catch (e) { console.error(e.message); return 1; }
  console.log(`signed in: ${n} active gcloud account, Drive token OK`);
  return 0;
}

function cmdStatus() {
  const pid = pendingPid();
  const n = activeAccounts();
  let token = "none";
  if (n) { try { accessToken(); token = "ok"; } catch { token = "missing"; } }
  console.log(`active accounts: ${n}\ntoken: ${token}\nlogin pending: ${pid ? `yes (pid ${pid})` : "no"}`);
  return n && token === "ok" ? 0 : 1;
}

function cmdCancel() {
  const pid = pendingPid();
  if (pid) { try { process.kill(pid, "SIGTERM"); } catch { /* already gone */ } }
  cleanup();
  console.log(pid ? `cancelled pending login (pid ${pid})` : "no pending login");
  return 0;
}

export async function main(argv = process.argv.slice(2)) {
  exitIfHelp(argv, USAGE);
  let args;
  try { args = parseLoginArgs(argv); } catch (e) { console.error(e.message); return 2; }
  if (args.mode === "code") return cmdCode(args.code);
  if (args.mode === "status") return cmdStatus();
  if (args.mode === "cancel") return cmdCancel();
  return cmdStart();
}

if (isMain(import.meta.url)) main().then((c) => process.exit(c));

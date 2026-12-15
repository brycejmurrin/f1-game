#!/usr/bin/env node
/**
 * @doc Phone-bridge sender: posts one `apex-cmd` fence (with the driver `by`) and, with --wait, prints its OWNER `apex-result`.
 * @skill phone-bridge
 *
 *   node tools/bridge/send.mjs --issue <n> --by <driver> (--file cmd.json | --cmd '<json>') [--wait] [--minutes 5] [--json]
 *   node tools/bridge/send.mjs --by <driver> --cmd '{"cmd":"ping"}' --dry-run      # the comment body only, posts nothing
 *
 * One POST per run (the command comment); --wait then GETs the thread since that comment until the reply whose `re` is
 * the command's id arrives (OWNER replies only: the repo is public). The parse is watch.mjs `parseResult`; a reply cut
 * at MAX_REPLY (`truncated`) is flagged so you ask for less. The token (GH_TOKEN / GITHUB_TOKEN / `gh auth token`)
 * goes only in the Authorization header. The page side is js/agent/apex-bridge.js (CMD_RE, the driver lease).
 * A `cmd` (and every `batch` step's) must be a key of the page's CMDS, read from js/agent/apex-bridge.js: a typo is
 * refused here (exit 2, --dry-run too) before it costs a round trip on the phone.
 * Exit: 0 posted / reply ok, 1 GitHub error, 2 bad args, 3 no token, 4 no reply in time, 5 reply ok:false.
 */
import fs from "node:fs";
import { githubToken, NO_TOKEN_HINT } from "../ci/github-token.mjs";
import { exitIfHelp } from "../lib/cli-args.mjs";
import { isMain } from "../lib/is-main.mjs";
import { proxyFetch } from "../lib/proxy-fetch.mjs";
import { parseResult, formatEvent, nextDelay, fetchSincePages, advanceSince } from "./watch.mjs";

const USAGE = `usage: node tools/bridge/send.mjs --issue <n> --by <driver> (--file cmd.json | --cmd '<json>') [--wait] [--minutes 5] [--every 5] [--repo o/r] [--json] [--dry-run]
  Posts one apex-cmd fence on the phone-bridge issue; with --wait prints the matching OWNER apex-result.
  --issue <n>     bridge issue number (required unless --dry-run)
  --by <driver>   the lease driver (<host>:<id>) written into the fence as "by"; omit only when no lease is set
  --file <f>      the command JSON ({"cmd":…, "args":…})
  --cmd '<json>'  the same, inline
  --wait          wait for the reply (GETs every --every s, rate-limit backoff, --minutes budget, default 5)
  --json          print the whole reply JSON instead of the one-line summary
  --dry-run       print the comment body and exit; no token, no network
  exit: 0 posted / reply ok, 1 GitHub error, 2 bad args, 3 no token, 4 no reply in time, 5 reply ok:false`;

const API = "https://api.github.com";
const BRIDGE_SRC = new URL("../../js/agent/apex-bridge.js", import.meta.url);

/** The page's command names: the keys of `const CMDS = { … };` in apex-bridge.js source. Pure; throws when not found. */
export function bridgeCommands(src) {
  const block = /\n  const CMDS = \{\n([\s\S]*?)\n  \};/.exec(src);
  if (!block) throw new Error("const CMDS = { … } not found in js/agent/apex-bridge.js");
  return new Set([...block[1].matchAll(/^ {4}([A-Za-z_$][\w$]*)\s*[,:]/gm)].map((m) => m[1]));
}

/** Throws when `msg.cmd`, or a `batch` step's cmd, is not one of `cmds`. Pure. */
export function checkKnown(msg, cmds) {
  const bad = (c) => { throw new Error(`unknown bridge command ${JSON.stringify(c)}: not in CMDS (js/agent/apex-bridge.js)`); };
  if (!cmds.has(msg.cmd)) bad(msg.cmd);
  const steps = msg.cmd === "batch" && msg.args && Array.isArray(msg.args.steps) ? msg.args.steps : [];
  for (const s of steps) if (!s || !cmds.has(s.cmd)) bad(s && s.cmd);
}

/**
 * The comment body for one command: a single apex-cmd fence the page's CMD_RE reads. Pure; throws on a bad command,
 * and, given `cmds` (bridgeCommands), on a name the page does not know.
 */
export function formatCommand(msg, by, cmds = null) {
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) throw new Error("the command must be a JSON object");
  if (typeof msg.cmd !== "string" || !msg.cmd) throw new Error('the command needs a "cmd" string');
  if (cmds) checkKnown(msg, cmds);
  const out = { ...msg };
  if (by != null) {
    if (out.by != null && out.by !== by) throw new Error(`the command's "by" (${out.by}) differs from --by (${by})`);
    out.by = by;
  }
  const json = JSON.stringify(out);
  // CMD_RE ends the fence at the first ``` : a backtick run inside a string would cut the JSON short on the page.
  if (json.includes("```")) throw new Error("the command JSON may not contain ``` (it would close the fence)");
  return "```apex-cmd\n" + json + "\n```";
}

/** The OWNER reply to command comment `cmdId` in `comments`, as {c, msg}; null when it has not arrived. Pure. */
export function findReply(comments, cmdId) {
  for (const c of Array.isArray(comments) ? comments : []) {
    if (!c || c.author_association !== "OWNER") continue;
    const msg = parseResult(c.body);
    if (msg && !msg.hello && Number(msg.re) === Number(cmdId)) return { c, msg };
  }
  return null;
}

/** The one-line summary of a reply, plus a `truncated` warning. Pure. */
export function replySummary(c, msg) {
  const line = formatEvent(c, msg);
  return msg.truncated != null ? `${line}\n  truncated: the value was ${msg.truncated} chars (over MAX_REPLY): ask for less` : line;
}

export function parseArgs(argv) {
  const o = { issue: null, repo: "brycejmurrin/f1-game", by: null, file: null, cmd: null, wait: false, json: false, dryRun: false, minutes: 5, every: 5 };
  const BOOL = { "--wait": "wait", "--json": "json", "--dry-run": "dryRun" };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i], v = argv[i + 1];
    if (BOOL[k]) { o[BOOL[k]] = true; continue; }
    if (!["--issue", "--repo", "--by", "--file", "--cmd", "--minutes", "--every"].includes(k)) throw new Error(`unknown argument ${k}`);
    if (v == null || v.startsWith("--")) throw new Error(`${k} needs a value`);
    i++;
    if (k === "--issue" || k === "--minutes" || k === "--every") {
      if (!/^\d+$/.test(v) || Number(v) <= 0) throw new Error(`${k} takes a positive integer, got ${JSON.stringify(v)}`);
      o[k.slice(2)] = Number(v);
    } else o[k.slice(2)] = v;
  }
  if (!o.file === !o.cmd) throw new Error("give exactly one of --file <cmd.json> or --cmd '<json>'");
  if (!o.dryRun && !o.issue) throw new Error("--issue <n> is required");
  if (!/^[\w.-]+\/[\w.-]+$/.test(o.repo)) throw new Error("--repo must be owner/name");
  o.every = Math.max(2, o.every);
  return o;
}

/** The command object from --file / --cmd. */
export function readCommand(o, readFile = (f) => fs.readFileSync(f, "utf8")) {
  const text = o.cmd != null ? o.cmd : readFile(o.file);
  try { return JSON.parse(text); } catch (e) { throw new Error(`the command is not JSON: ${e.message}`); }
}

const ghHeaders = (token) => ({ Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "apex-bridge-send" });

/**
 * Post, then (with o.wait) poll for the reply. Every GitHub call goes through io.fetch (a stub in tests).
 * @param {object} o parseArgs output
 * @param {{fetch:Function, token:string, out:(s:string)=>void, err:(s:string)=>void, sleep:(ms:number)=>Promise<void>, now:()=>number, body:string}} io
 * @returns {Promise<number>} the exit code
 */
export async function send(o, io) {
  const base = `${API}/repos/${o.repo}/issues/${o.issue}/comments`;
  const headers = ghHeaders(io.token);
  let res;
  try {
    res = await io.fetch(base, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ body: io.body }) });
  } catch (e) { io.err(`post failed: ${String(e && e.message).slice(0, 120)}`); return 1; }
  if (res.status !== 201) { io.err(`GitHub ${res.status} on the post: check the token's Issues write access and the issue number`); return 1; }
  const posted = await res.json();
  io.out(`posted id=${posted.id} at=${posted.created_at}${posted.html_url ? " " + posted.html_url : ""}`);
  if (!o.wait) return 0;
  const start = io.now();
  let since = posted.created_at, errors = 0, lastWhy = null;
  for (;;) {
    if (io.now() - start > o.minutes * 60_000) { io.err(`no reply to ${posted.id} in ${o.minutes} min`); return 4; }
    let r = null, got = null;
    // Every since= page (#11518 m6): a busy thread puts the reply past the first 100 comments.
    try { got = await fetchSincePages(io.fetch, base, since, { method: "GET", headers }); r = got.res; }
    catch (e) { errors++; io.err(`fetch failed: ${String(e && e.message).slice(0, 120)}`); }
    if (got && got.rows) {
      errors = 0;
      const hit = findReply(got.rows, posted.id);
      if (hit) {
        io.out(o.json ? JSON.stringify(hit.msg, null, 2) : replySummary(hit.c, hit.msg));
        return hit.msg.ok === false ? 5 : 0;
      }
      since = advanceSince(since, got.rows);
    } else if (r && (r.status === 401 || r.status === 404)) { io.err(`GitHub ${r.status} reading the thread`); return 1; }
    else if (r) errors++;
    const d = nextDelay(r, { baseMs: o.every * 1000, now: io.now(), errors });
    if (d.why && d.why !== lastWhy) io.err(`backoff ${Math.round(d.ms / 1000)} s: ${d.why}`);
    lastWhy = d.why;
    await io.sleep(d.ms);
  }
}

if (isMain(import.meta.url)) {
  exitIfHelp(process.argv.slice(2), USAGE);
  let o, body;
  try { o = parseArgs(process.argv.slice(2)); body = formatCommand(readCommand(o), o.by, bridgeCommands(fs.readFileSync(BRIDGE_SRC, "utf8"))); }
  catch (e) { console.error(`${e.message}\n${USAGE}`); process.exit(2); }
  if (o.dryRun) { console.log(body); process.exit(0); }
  const token = githubToken();
  if (!token) { console.error(NO_TOKEN_HINT); process.exit(3); }
  process.exitCode = await send(o, {
    fetch: proxyFetch, token, body,
    out: (s) => console.log(s), err: (s) => console.error(s),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)), now: () => Date.now(),
  });
}

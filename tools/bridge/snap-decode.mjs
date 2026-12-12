#!/usr/bin/env node
/**
 * @doc Phone-bridge snap decoder: a `snap` reply's `value.jpeg` data URL written out as a .jpg, from a file or the issue.
 * @skill phone-bridge
 *
 *   node tools/bridge/snap-decode.mjs --file <reply.json> [--out scratch/phone-snap.jpg]
 *   node tools/bridge/snap-decode.mjs --issue <n> [--re <cmd comment id>] [--repo o/r] [--out <file.jpg>]
 *
 * A file holds an `apex-result` reply, its `value`, or a `batch` reply with a `snap` step (overlay.mjs `pick`).
 * --issue reads the thread's newest OWNER snap reply (or the one answering --re); GETs only, the token only in the
 * Authorization header. Default out: scratch/phone-snap-<re or time>.jpg; --out must stay under artifacts/ or scratch/.
 * Prints `<path> <w>x<h> q=<q> <bytes> B`. Exit: 0 written, 1 no snap / GitHub error, 2 bad args, 3 no token.
 */
import fs from "node:fs";
import path from "node:path";
import { githubToken, NO_TOKEN_HINT } from "../ci/github-token.mjs";
import { exitIfHelp } from "../lib/cli-args.mjs";
import { isMain } from "../lib/is-main.mjs";
import { proxyFetch } from "../lib/proxy-fetch.mjs";
import { parseResult } from "./watch.mjs";
import { pick, safeOut, OUT_ROOTS } from "./overlay.mjs";

const USAGE = `usage: node tools/bridge/snap-decode.mjs (--file <reply.json> | --issue <n> [--re <id>] [--repo o/r]) [--out <file.jpg>]
  Writes a phone-bridge snap reply's JPEG to disk and prints its path.
  --file <f>   an apex-result reply, its value, or a batch reply holding a snap step
  --issue <n>  read the newest OWNER snap reply from that bridge issue instead
  --re <id>    with --issue: the reply to this command comment id
  --repo o/r   repository (default brycejmurrin/f1-game)
  --out <f>    .jpg path under artifacts/ or scratch/ (default scratch/phone-snap-<re|time>.jpg)
  exit: 0 written, 1 no snap reply or GitHub error, 2 bad args, 3 no token`;

const PREFIX = "data:image/jpeg;base64,";

/** The JPEG bytes of a snap value; throws when it is not an inline JPEG data URL. Pure. */
export function decodeJpeg(snap) {
  const url = snap && snap.jpeg;
  if (typeof url !== "string" || !url.startsWith(PREFIX)) throw new Error("not a snap value (no data:image/jpeg;base64 URL)");
  const buf = Buffer.from(url.slice(PREFIX.length), "base64");
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error("the data URL does not decode to a JPEG (no FF D8 start)");
  return buf;
}

/** The newest OWNER snap reply on a thread (or the one with re === `re`), as {re, snap}; null when absent. Pure. */
export function findSnap(comments, re = null) {
  const list = (Array.isArray(comments) ? comments : []).filter((c) => c && c.author_association === "OWNER");
  for (let i = list.length - 1; i >= 0; i--) {
    const msg = parseResult(list[i].body);
    if (!msg || (re != null && Number(msg.re) !== Number(re))) continue;
    const snap = pick(msg, "snap");
    if (snap) return { re: msg.re ?? null, snap };
  }
  return null;
}

export function parseArgs(argv) {
  const o = { file: null, issue: null, re: null, repo: "brycejmurrin/f1-game", out: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i], v = argv[i + 1];
    if (!["--file", "--issue", "--re", "--repo", "--out"].includes(k) || v == null || v.startsWith("--")) throw new Error("unknown or empty flag: " + k);
    o[k.slice(2)] = v; i++;
  }
  for (const k of ["issue", "re"]) if (o[k] != null && !/^\d+$/.test(o[k])) throw new Error(`--${k} takes a number`);
  if (!o.file === (o.issue == null)) throw new Error("give --file <reply.json> or --issue <n>");
  if (o.re != null && o.issue == null) throw new Error("--re goes with --issue");
  if (!/^[\w.-]+\/[\w.-]+$/.test(o.repo)) throw new Error("--repo must be owner/name");
  return o;
}

async function thread(o, token, fetchImpl) {
  const all = [];
  for (let page = 1; page <= 20; page++) {
    const r = await fetchImpl(`https://api.github.com/repos/${o.repo}/issues/${o.issue}/comments?per_page=100&page=${page}`, {
      headers: { Accept: "application/vnd.github+json", Authorization: "Bearer " + token, "X-GitHub-Api-Version": "2022-11-28" } });
    if (!r.ok) throw new Error("GitHub " + r.status);
    const got = await r.json();
    all.push(...got);
    if (got.length < 100) break;
  }
  return all;
}

export async function main(argv, { fetchImpl = proxyFetch, token = null, now = Date.now(), log = console.log, error = console.error } = {}) {
  let o;
  try { o = parseArgs(argv); } catch (e) { error(e.message + "\n" + USAGE); return 2; }
  if (o.out && !safeOut(o.out)) { error(`--out must be under ${OUT_ROOTS.join(" or ")}: ${o.out}`); return 2; }
  let found;
  if (o.issue != null) {
    const tok = token || githubToken();
    if (!tok) { error(NO_TOKEN_HINT); return 3; }
    try { found = findSnap(await thread(o, tok, fetchImpl), o.re); } catch (e) { error(e.message); return 1; }
  } else {
    let obj;
    try { obj = JSON.parse(fs.readFileSync(o.file, "utf8")); } catch (e) { error(`cannot read --file: ${e.message}`); return 2; }
    const snap = pick(obj, "snap");
    found = snap ? { re: obj.re ?? null, snap } : null;
  }
  if (!found) { error("no snap reply found"); return 1; }
  let buf;
  try { buf = decodeJpeg(found.snap); } catch (e) { error(e.message); return 1; }
  const out = o.out || path.join("scratch", `phone-snap-${found.re ?? new Date(now).toISOString().replace(/[:.]/g, "-")}.jpg`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, buf);
  const s = found.snap;
  log(`${out} ${s.w ?? "?"}x${s.h ?? "?"} q=${s.q ?? "?"} ${buf.length} B`);
  return 0;
}

if (isMain(import.meta.url)) {
  exitIfHelp(process.argv.slice(2), USAGE);
  process.exitCode = await main(process.argv.slice(2));
}

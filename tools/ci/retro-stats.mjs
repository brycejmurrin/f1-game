#!/usr/bin/env node
// retro-stats.mjs — the four measurements every fleet retro re-derived by hand, as one script (#8584 R2).
// @doc Retro numbers: sync merge-tree conflict replay, Actions job queue waits, train boarding gaps, transcript tallies.
// @section runner
// @skill dispatcher
//
// Why: two retros on 2026-12-04 each spent about 10 subagents re-measuring the same four things. Each subcommand
// prints `= <name> …` summary lines a retro comment can quote, plus `--json` for another tool. Read-only: git reads,
// GitHub REST GETs, saved files; nothing is written but `--save`.
//
//   node tools/ci/retro-stats.mjs conflicts [--since <iso>] [--ref <ref>]   # every sync merge on a PR that landed: replay
//                                                       # `git merge-tree` of its parents — was the sync needed (a conflict) or clean?
//   node tools/ci/retro-stats.mjs queue <jobs.json>...  # saved `actions/runs/<id>/jobs` pages: queue wait = started_at - created_at
//   node tools/ci/retro-stats.mjs queue --run <id>,<id> # the same, fetched (one GET per run)
//   node tools/ci/retro-stats.mjs boarding --since <iso> [--save <f>]   # `land` label → the first train PR whose manifest carries the car
//   node tools/ci/retro-stats.mjs boarding --from <f>   # the same from a --save file (offline, the unit test's shape)
//   node tools/ci/retro-stats.mjs catches --since <iso> [--run <id>,<id>] [<jobs.json>...] [--save <f>]   # #14039: per group,
//                                                       # merged PRs tagged `caught:ci <group>` per CPU-s its jobs spent
//   node tools/ci/retro-stats.mjs catches --from <f>    # the same from a --save file ({prs, jobs}; offline)
//   node tools/ci/retro-stats.mjs transcripts <page.txt>... [--created <iso> --updated <iso> [--cost <usd>]]   # ONE session's saved
//                                                       # list_events pages (newest first): summary + tools, bash, denials, skills, agents,
//                                                       # waits-by-cause tallies; with --created, a page that is another session's ends the
//                                                       # read there (the clean prefix) and `= read k/N pages` reports the share
//   node tools/ci/retro-stats.mjs store add --window <w> --session <session_…> <page.txt>... [--created <iso> --updated <iso> [--cost <usd>]] [--force]
//                                                       # D-089 R3: read ONE session's pages once into the window's store
//   node tools/ci/retro-stats.mjs store need --window <w> <session_…>...   # the sessions with no digest yet: spawn readers for these only
//   node tools/ci/retro-stats.mjs store list --window <w>                 # every digest in the window: what a lens retro reads
//   node tools/ci/retro-stats.mjs store pack --window <w> [--out <file>]  # ONE comment body (```retro-store) to post on the retro issue
//   node tools/ci/retro-stats.mjs store pull --window <w> (--issue <n> | --from <file>)   # restore the window from that comment
//                                                       # store root: scratch/retro-store (--store <dir> for another)
//   node tools/ci/retro-stats.mjs agents <page.txt>... [--since <iso>] [--cards <dir>]   # children's saved list_events
//                                                       # pages: spawns per agent card in the window, one row per card in
//                                                       # .claude/agents/ (0-spawn cards included), from subagent_stats.by_type
//   add --json to any subcommand for the rows instead of the text.
//
// conflicts without --ref compares origin/<deploy> with `git ls-remote` first: a lag refuses (exit 1) naming the fetch.
// Exit: 0 printed, 1 unreadable input, a failed fetch or a stale origin/<deploy>, 2 usage, 3 not even the first transcript page is the session's (MISATTRIBUTED; `store add` stores it UNREAD).
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { makeFlags } from "../lib/cli-args.mjs";
import { api, DEPLOY } from "./github-api.mjs";
import { trainManifest, TRAIN_PREFIX } from "./merge-train.mjs";
import { extractPage, bodyOf, runtimeSessionId, byTypeOf, maxByType } from "./lib/transcript-parse.mjs";
import { parseJson, normalize, summarize, summaryLine, reconcileAttribution, tallyTools, tallyBash, tallyDenials, tallySkills, tallyAgents, waitRows, renderWaits }
  from "./session-transcript.mjs";

// ---- shared ---------------------------------------------------------------------------------------------

/** Nearest-rank percentile of numbers (0 for none). Pure. */
export function pct(xs, p) {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return 0;
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))];
}
export const dur = (sec) => (sec >= 3600 ? `${(sec / 3600).toFixed(1)}h` : sec >= 60 ? `${Math.round(sec / 60)}m` : `${Math.round(sec)}s`);
const spread = (xs) => `p50 ${dur(pct(xs, 50))} · p90 ${dur(pct(xs, 90))} · max ${dur(pct(xs, 100))}`;

// ---- conflicts: the merge-tree replay of sync merges ----------------------------------------------------

/** A landing merge (`Merge pull request #n from owner/<ref>`) → {pr, ref}; a train merge is not a car. Pure. */
export function landingMerge(subject) {
  const m = /^Merge pull request #(\d+) from [^/\s]+\/(\S+)/.exec(String(subject || ""));
  return m ? { pr: Number(m[1]), ref: m[2], train: m[2].startsWith(TRAIN_PREFIX) } : null;
}
/** A sync merge: the deploy branch merged INTO a PR branch (sync-pr.mjs, or a hand merge of the same shape). Pure. */
export const SYNC_RE = new RegExp(`^Merge (remote-tracking )?branch '(origin/)?${DEPLOY.replace(/[/.]/g, "\\$&")}'( into \\S+)?`);
export const isSync = (subject) => SYNC_RE.test(String(subject || ""));

/** Replay one merge's parents. `git` → {status, stdout}. Exit 0 clean, 1 conflicted (paths after the tree line). */
export function replay(p1, p2, git) {
  const r = git(["merge-tree", "--write-tree", "--name-only", "--no-messages", p1, p2]);
  if (r.status === 0) return { clean: true, files: [] };
  if (r.status === 1) return { clean: false, files: String(r.stdout || "").split("\n").slice(1).map((s) => s.trim()).filter(Boolean) };
  return { clean: null, files: [], error: `merge-tree exit ${r.status}` };
}

/** Per landed PR: its sync merges, each replayed. `git` is injectable (the test fakes it). */
export function conflictReplay({ since = "", ref = `origin/${DEPLOY}`, git = gitRun } = {}) {
  const log = git(["log", ref, "--merges", ...(since ? [`--since=${since}`] : []), "--format=%H %P%x09%s"]);
  if (log.status !== 0) throw new Error(`git log ${ref} failed: ${String(log.stderr || "").trim()}`);
  const prs = [];
  for (const line of String(log.stdout).split("\n").filter(Boolean)) {
    const [shas, subject] = line.split("\t");
    const [h, p1, p2] = shas.split(" ");
    const lm = landingMerge(subject);
    if (!lm || lm.train || !p2) continue;
    const side = git(["log", `${p1}..${p2}`, "--merges", "--format=%H %P%x09%s%x09%b"]);
    const syncs = [];
    for (const s of String(side.stdout || "").split("\n").filter(Boolean)) {
      const [ss, subj, body = ""] = s.split("\t");
      if (!isSync(subj)) continue;
      const [sh, a, b] = ss.split(" ");
      const rp = replay(a, b, git);
      syncs.push({ sha: sh.slice(0, 8), recorded: /# Conflicts:/.test(body), ...rp });
    }
    prs.push({ pr: lm.pr, merge: h.slice(0, 8), syncs });
  }
  return prs;
}
/** The default ref read without a fetch: is the local `origin/<deploy>` the remote's tip? A stale ref replays only
 *  the merges it has and printed `= conflicts 0 PRs landed` for a window with 102 (#8584 retro r3, #9551 m2).
 *  `git` is injectable (the test runs it in a temp repo). → {local, remote, stale}; `stale` is null when either
 *  side is unreadable (offline, no such ref): the caller warns then, it refuses only a known lag. */
export function deployRefLag({ deploy = DEPLOY, git = gitRun, cwd } = {}) {
  const loc = git(["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${deploy}`], cwd);
  const rem = git(["ls-remote", "origin", `refs/heads/${deploy}`], cwd);
  const local = loc.status === 0 ? String(loc.stdout).trim() : "";
  const remote = rem.status === 0 ? (String(rem.stdout).trim().split(/\s+/)[0] || "") : "";
  return { local, remote, stale: local && remote ? local !== remote : null };
}
export function staleRefMessage(lag, deploy = DEPLOY) {
  if (lag.stale === null) return `retro-stats: warning: could not compare origin/${deploy} with the remote (local ${lag.local.slice(0, 8) || "missing"}, remote ${lag.remote.slice(0, 8) || "unreadable"}); the replay may miss merges — \`git fetch origin ${deploy}\` first, or pass --ref`;
  return `retro-stats: origin/${deploy} is ${lag.local.slice(0, 8)} but the remote tip is ${lag.remote.slice(0, 8)}: a stale ref undercounts landed PRs. Run \`git fetch origin ${deploy}\`, or pass --ref <ref> to replay that ref as it is.`;
}

export function renderConflicts(prs) {
  const all = prs.flatMap((p) => p.syncs);
  const synced = prs.filter((p) => p.syncs.length);
  const lines = synced.sort((a, b) => b.syncs.length - a.syncs.length || a.pr - b.pr).slice(0, 15).map((p) => {
    const c = p.syncs.filter((s) => s.clean === false);
    return `#${p.pr} syncs ${p.syncs.length} · conflicted ${c.length}${c.length ? ` (${[...new Set(c.flatMap((s) => s.files))].slice(0, 4).join(", ")})` : ""}`;
  });
  const bad = all.filter((s) => s.clean === false).length, clean = all.filter((s) => s.clean === true).length;
  return [...lines,
    `= conflicts ${prs.length} PRs landed · ${synced.length} synced · ${all.length} syncs: ${bad} conflicted, ${clean} clean (a clean sync was not needed for the merge itself)${all.length - bad - clean ? `, ${all.length - bad - clean} unreplayable` : ""}`].join("\n");
}

// ---- queue: Actions job queue waits ---------------------------------------------------------------------

/** Jobs (a jobs page's `jobs[]`, or several concatenated) → {name, wait} in seconds; unstarted jobs drop. Pure. */
export function queueWaits(jobs) {
  const out = [];
  for (const j of jobs || []) {
    const c = Date.parse(j.created_at || ""), s = Date.parse(j.started_at || "");
    if (!Number.isFinite(c) || !Number.isFinite(s) || s < c) continue;
    out.push({ name: String(j.name || "?").replace(/\s*\(.*\)$/, ""), run: j.run_id || null, wait: Math.round((s - c) / 1000) });
  }
  return out;
}
export function renderQueue(waits) {
  const by = {};
  for (const w of waits) (by[w.name] ||= []).push(w.wait);
  const rows = Object.entries(by).sort((a, b) => pct(b[1], 90) - pct(a[1], 90)).slice(0, 8)
    .map(([k, xs]) => `${k}: ${xs.length} jobs · ${spread(xs)}`);
  return [...rows, `= queue ${waits.length} jobs in ${new Set(waits.map((w) => w.run)).size} runs · ${spread(waits.map((w) => w.wait))}`].join("\n");
}

// ---- boarding: land label → first train that carries the car --------------------------------------------

/** trains: [{pr, created_at, cars: [n]}]; lands: {n: [iso of each `land` labeled event]}. Per car, the gap from the
 *  latest `land` at or before the first train that carries it. A car never boarded, or boarded before any `land` the
 *  record shows, is left out and counted. Pure. */
export function boardingGaps({ trains = [], lands = {} }) {
  const sorted = [...trains].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const gaps = [], unmatched = [];
  for (const [car, times] of Object.entries(lands)) {
    const pr = Number(car);
    const first = sorted.find((t) => t.cars.includes(pr) && (times || []).some((x) => x <= t.created_at));
    if (!first) { unmatched.push(pr); continue; }
    const land = (times || []).filter((x) => x <= first.created_at).sort().pop();
    gaps.push({ pr, train: first.pr, land, boarded: first.created_at, gap: Math.round((Date.parse(first.created_at) - Date.parse(land)) / 1000) });
  }
  return { gaps: gaps.sort((a, b) => b.gap - a.gap), unmatched: unmatched.sort((a, b) => a - b) };
}
export function renderBoarding({ gaps, unmatched }, trains = 0) {
  return [...gaps.slice(0, 10).map((g) => `#${g.pr} land ${g.land.slice(11, 16)}Z → train #${g.train} ${g.boarded.slice(11, 16)}Z: ${dur(g.gap)}`),
    `= boarding ${gaps.length} cars over ${trains} trains · ${spread(gaps.map((g) => g.gap))}${unmatched.length ? ` · ${unmatched.length} with no land-then-train pair (${unmatched.slice(0, 6).map((n) => `#${n}`).join(" ")})` : ""}`].join("\n");
}
/** Live fetch for `boarding --since`: train PRs created since, their manifests, each car's `land` labeled events. */
export function fetchBoarding(since, get = api) {
  const trains = [];
  for (let page = 1; page <= 10; page++) {
    const r = get(`pulls?state=all&sort=created&direction=desc&per_page=100&page=${page}`);
    if (r.error) throw new Error(`pulls page ${page}: ${r.error}`);
    const list = r.json || [];
    for (const p of list) {
      if (p.created_at < since || !String(p.head?.ref || "").startsWith(TRAIN_PREFIX)) continue;
      const m = trainManifest(p.body);
      if (m) trains.push({ pr: p.number, created_at: p.created_at, cars: m.cars.map((c) => c.pr) });
    }
    if (list.length < 100 || list[list.length - 1].created_at < since) break;
  }
  const lands = {};
  for (const car of new Set(trains.flatMap((t) => t.cars))) {
    const r = get(`issues/${car}/events?per_page=100`);
    if (r.error) throw new Error(`events of #${car}: ${r.error}`);
    lands[car] = (r.json || []).filter((e) => e.event === "labeled" && e.label?.name === "land").map((e) => e.created_at);
  }
  return { trains, lands };
}

// ---- catches: what CI caught per group per CPU-second (#14039 m1) ------------------------------------------

/** A PR body's `caught:ci <group>[, <group>…]` tag lines → the groups whose red caught a real defect before landing
 *  (a `test:` prefix is dropped; case folds). The tag is the owner's record, written when a CI red was the change's
 *  bug and not a flake. Pure. */
export const CAUGHT_RE = /^\s*(?:[-*]\s*)?caught:ci\s+(.+)$/gim;
export const groupKey = (g) => String(g || "").trim().toLowerCase().replace(/^test:/, "");
export function caughtGroups(body) {
  const out = new Set();
  for (const m of String(body || "").matchAll(CAUGHT_RE)) for (const g of m[1].split(/[\s,]+/)) if (groupKey(g)) out.add(groupKey(g));
  return [...out];
}
/** A job's group: the text in its trailing parentheses (`node (tooling-fast)` → tooling-fast), else its name. Pure. */
export const jobGroup = (name) => groupKey(/\(([^()]+)\)\s*$/.exec(String(name || ""))?.[1] || String(name || "?"));

/** { prs: [{number, body}], jobs: Actions jobs } → one row per group: catches (PRs tagging it), the group's CPU-s
 *  (each job's completed_at − started_at), and catches per 1000 CPU-s. A tagged group no job ran keeps cpu 0 (rate
 *  null). Rows sort by rate, then catches. Pure. */
export function catchRows({ prs = [], jobs = [] }) {
  const by = {};
  const row = (g) => (by[g] ||= { group: g, catches: 0, prs: [], cpu: 0, jobs: 0 });
  for (const j of jobs) {
    const s = Date.parse(j.started_at || ""), e = Date.parse(j.completed_at || "");
    if (!Number.isFinite(s) || !Number.isFinite(e) || e < s) continue;
    const r = row(jobGroup(j.name)); r.cpu += Math.round((e - s) / 1000); r.jobs++;
  }
  for (const p of prs) for (const g of caughtGroups(p.body)) { const r = row(g); r.catches++; r.prs.push(p.number); }
  return Object.values(by).map((r) => ({ ...r, perKcpu: r.cpu ? Math.round((r.catches / r.cpu) * 1e6) / 1000 : null }))
    .sort((a, b) => (b.perKcpu ?? -1) - (a.perKcpu ?? -1) || b.catches - a.catches || a.group.localeCompare(b.group));
}
export function renderCatches(rows, prs = 0) {
  const caught = rows.reduce((n, r) => n + r.catches, 0), cpu = rows.reduce((n, r) => n + r.cpu, 0);
  return [...rows.map((r) => `${r.group}: ${r.catches} caught · ${r.cpu} CPU-s over ${r.jobs} jobs · ${r.perKcpu == null ? "no CPU read" : `${r.perKcpu}/kCPU-s`}${r.prs.length ? ` (${r.prs.slice(0, 6).map((n) => `#${n}`).join(" ")})` : ""}`),
    `= catches ${caught} over ${prs} PRs · ${rows.length} groups · ${cpu} CPU-s · ${rows.filter((r) => r.cpu && !r.catches).length} groups caught nothing`].join("\n");
}
/** Live fetch for `catches --since`: PRs merged since whose body carries a `caught:ci` tag. */
export function fetchCaught(since, get = api) {
  const prs = [];
  for (let page = 1; page <= 10; page++) {
    const r = get(`pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`);
    if (r.error) throw new Error(`pulls page ${page}: ${r.error}`);
    const list = r.json || [];
    for (const p of list) if (p.merged_at && p.merged_at >= since && caughtGroups(p.body).length) prs.push({ number: p.number, body: p.body });
    if (list.length < 100 || list[list.length - 1].updated_at < since) break;
  }
  return prs;
}

// ---- transcripts ----------------------------------------------------------------------------------------

/** #13081 A-R11: list_events on an archived session can hand back another session's events past some page (14 of 71
 *  sessions, 20%, plus "Invalid before_id"). The pages, in the order saved (newest first, as list_events pages back),
 *  are kept up to the first one whose addition fails attribution: the clean prefix. Returns { events, read, total,
 *  readEvents, totalEvents, why } (`why`: the first bad page's reasons; read 0 = nothing attributable). Pure. */
export function cleanPrefix(pages, session) {
  const totalEvents = pages.reduce((s, p) => s + p.length, 0);
  let kept = [], read = 0, why = null;
  for (const page of pages) {
    const r = reconcileAttribution([...kept, ...page], session);
    if (!r.ok) { why = r.why; break; }
    kept = r.events;
    read++;
  }
  const readEvents = pages.slice(0, read).reduce((s, p) => s + p.length, 0);
  return { events: kept, read, total: pages.length, readEvents, totalEvents, why };
}
/** The read-share line: `= read k/N pages · e/t events (p%)`, plus the first bad page's reason when short. Pure. */
export function readShareLine({ read, total, readEvents, totalEvents, why }) {
  const share = totalEvents ? Math.round((readEvents / totalEvents) * 100) : 100;
  return `= read ${read}/${total} pages · ${readEvents}/${totalEvents} events (${share}%)${why ? ` — PARTIAL: page ${read + 1} is not this session's (${why.join("; ")}); the clean prefix is reported` : ""}`;
}

/** One session's saved pages → the summary line, the tallies and the waits line, or {misattributed} when not even the
 *  first page is this session's. With `meta`, a later bad page keeps the clean prefix (cleanPrefix) and the read-share
 *  line ends the output. Pure. */
export function transcriptStats(texts, meta = null) {
  const pages = texts.map((t) => extractPage(t).events);
  let events = pages.flat(), share = null;
  if (meta) {
    const p = cleanPrefix(pages, { created_at: meta.created, updated_at: meta.updated, ...(meta.cost != null ? { usage: { cost_usd: meta.cost } } : {}) });
    if (!p.read) return { misattributed: p.why };
    events = p.events;
    share = readShareLine(p);
  }
  const rows = normalize(events);
  return { lines: [summaryLine(summarize(rows)), tallyTools(rows), tallyBash(rows), tallyDenials(rows), tallySkills(rows), tallyAgents(rows), renderWaits(waitRows(events)), ...(share ? [share] : [])] };
}

// ---- store: one transcript read per window (D-089 R3) ---------------------------------------------------

/** #13176 R3: 8 lens retros on one window each re-read the same sessions (72 session-reader spawns, $28.66), and the
 *  pages died with each container. The store keeps ONE digest per session per window: `add` reads a session's saved
 *  pages once (transcriptStats), `need` names the sessions still unread, `list` prints the digests a lens retro reads,
 *  `pack` folds the window into ONE retro-issue comment body (gzip+base64 in a ```retro-store block, under GitHub's
 *  65,536-char limit) and `pull` restores it in a fresh container. Layout: `<root>/<window>/<session>.json`. */
export const STORE_ROOT = path.join(fileURLToPath(new URL("../..", import.meta.url)), "scratch", "retro-store");
export const STORE_ACTIONS = ["add", "list", "need", "pack", "pull"];
export const PACK_MAX = 60_000; // GitHub's comment limit is 65,536; gh-post appends the footer
const WINDOW_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,79}$/;
const SESSION_RE = /^(?:session|cse)_[A-Za-z0-9]{6,}$/;
const PACK_LOGINS = ["brycejmurrin"]; // every agent posts as the owner's login; a pack by anyone else is not read
const FENCE = "```";

export function storeDir(root, window) {
  if (!WINDOW_RE.test(String(window || ""))) throw new Error(`--window takes a slug of letters, digits and . _ + - (got ${JSON.stringify(window ?? "")})`);
  return path.join(root, window);
}
const recordPath = (root, window, session) => path.join(storeDir(root, window), `${session}.json`);

/** Every record of a window, by session id. A missing window is empty. */
export function storeRecords(root, window) {
  const dir = storeDir(root, window);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => SESSION_RE.test(f.replace(/\.json$/, "")) && f.endsWith(".json")).sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")));
}

/** Read one session's saved pages ONCE into the store. A session whose first page is not its own is stored `unread`
 *  (so no lens retro re-reads it) and reported as such. A second add of the same session refuses unless `force`. */
export function storeAdd({ root = STORE_ROOT, window, session, texts, meta = null, now = () => new Date(), force = false }) {
  if (!SESSION_RE.test(String(session || ""))) throw new Error("store add takes --session <session_…>");
  if (!texts?.length) throw new Error("store add takes the session's saved list_events pages");
  const file = recordPath(root, window, session);
  if (fs.existsSync(file) && !force) {
    const old = JSON.parse(fs.readFileSync(file, "utf8"));
    throw new Error(`${session} is already in the store for ${window} (added ${old.added}); read it with \`store list\`, or pass --force to re-read`);
  }
  const s = transcriptStats(texts, meta);
  const rec = { v: 1, window, session, added: now().toISOString(), pages: texts.length,
    created: meta?.created || null, updated: meta?.updated || null, cost: meta?.cost ?? null,
    unread: s.misattributed || null, lines: s.lines || [] };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(rec, null, 1) + "\n");
  return rec;
}

/** The sessions in `sessions` with no record yet: the only ones a reader is spawned for. Pure over the store. */
export function storeNeed({ root = STORE_ROOT, window, sessions }) {
  const have = new Set(storeRecords(root, window).map((r) => r.session));
  const want = [...new Set(sessions)];
  return { need: want.filter((s) => !have.has(s)), have: want.filter((s) => have.has(s)) };
}

const readShare = (r) => (r.lines.find((l) => l.startsWith("= read ")) || "").replace(/^= read (\S+) pages.*?\((\d+%)\).*/, "$1 pages $2");
export function renderStoreList(window, recs) {
  const cost = recs.reduce((s, r) => s + (Number.isFinite(r.cost) ? r.cost : 0), 0);
  const unread = recs.filter((r) => r.unread).length;
  return [...recs.flatMap((r) => r.unread
    ? [`${r.session} UNREAD — ${r.unread.join("; ")}`]
    : [`${r.session}${readShare(r) ? ` (${readShare(r)})` : ""}`, ...r.lines.map((l) => `  ${l}`)]),
  `= store ${window} ${recs.length} sessions · ${unread} unread · $${cost.toFixed(2)} given`].join("\n");
}

/** The window's records as ONE comment body: a readable header, then gzip+base64 JSON in a ```retro-store block. */
export function packBody(window, recs) {
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(recs))).toString("base64");
  const body = `retro-store ${window}: ${recs.length} session digests (${recs.filter((r) => r.unread).length} unread). `
    + `Restore with \`node tools/ci/retro-stats.mjs store pull --window ${window} --issue <this issue>\`.\n\n`
    + `${FENCE}retro-store\nwindow: ${window}\nsessions: ${recs.length}\ngz: ${gz}\n${FENCE}`;
  if (body.length > PACK_MAX) throw new Error(`the ${window} pack is ${body.length} chars, over ${PACK_MAX}: split the window`);
  return body;
}

/** A comment body's ```retro-store block → { window, records } | null. Pure. */
export function parsePack(body) {
  const b = String(body || "").match(/```retro-store\n([\s\S]*?)```/);
  if (!b) return null;
  const field = (k) => (b[1].match(new RegExp(`^${k}:[ \\t]*(.*)$`, "m")) || [])[1]?.trim() || null;
  const window = field("window"), gz = field("gz");
  if (!window || !gz) return null;
  return { window, records: JSON.parse(zlib.gunzipSync(Buffer.from(gz, "base64")).toString("utf8")) };
}

/** Restore a window's records from comment bodies (oldest first): a newer `added` replaces an older one, a record
 *  already local and at least as new is kept. → { added, kept, packs } */
export function storePull({ root = STORE_ROOT, window, comments }) {
  const local = new Map(storeRecords(root, window).map((r) => [r.session, r]));
  let added = 0, kept = 0, packs = 0;
  for (const c of comments) {
    if (c?.user && !PACK_LOGINS.includes(c.user.login)) continue;
    const p = parsePack(c?.body);
    if (!p || p.window !== window) continue;
    packs++;
    for (const r of p.records) {
      if (!SESSION_RE.test(String(r?.session || ""))) continue;
      const have = local.get(r.session);
      if (have && String(have.added) >= String(r.added)) { kept++; continue; }
      fs.mkdirSync(storeDir(root, window), { recursive: true });
      fs.writeFileSync(recordPath(root, window, r.session), JSON.stringify(r, null, 1) + "\n");
      local.set(r.session, r);
      added++;
    }
  }
  return { added, kept, packs };
}
/** An issue's comments, every page (100 a page). */
export function fetchComments(issue, get = api) {
  const out = [];
  for (let page = 1; page <= 30; page++) {
    const r = get(`issues/${issue}/comments?per_page=100&page=${page}`);
    if (r.error) throw new Error(`comments of #${issue} page ${page}: ${r.error}`);
    out.push(...(r.json || []));
    if ((r.json || []).length < 100) break;
  }
  return out;
}

// ---- agents: spawns per agent card over a window (#13551 J7a) -------------------------------------------

/** Agent card names in `dir` (`.claude/agents/*.md`, the frontmatter `name:`, else the file stem; README skipped). */
export function cardNames(dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../.claude/agents")) {
  return fs.readdirSync(dir).filter((f) => f.endsWith(".md") && f !== "README.md").map((f) => {
    const m = /^---\n[\s\S]*?^name:\s*(\S+)\s*$/m.exec(fs.readFileSync(path.join(dir, f), "utf8"));
    return m ? m[1] : f.replace(/\.md$/, "");
  }).sort();
}

/** Pages (each an events[] of one child session; several pages of one session merge by its runtime session id) →
 *  spawns per subagent type inside [since, ∞). `subagent_stats.by_type` is cumulative per session, so a session's
 *  count is its max inside the window less its max before it (#13551 J6), summed over the sessions. Pure. */
export function agentSpawns(pages, { since = "" } = {}) {
  const sessions = new Map();
  const lo = since ? Date.parse(since) : null;
  pages.forEach((events, i) => {
    const key = events.map(runtimeSessionId).find(Boolean) || `page#${i}`;
    const s = sessions.get(key) || { before: [], inside: [] };
    for (const ev of events) {
      if (!ev.result) continue;
      const bt = byTypeOf(bodyOf(ev, "result"));
      if (!bt) continue;
      (lo != null && Date.parse(ev.created_at || "") < lo ? s.before : s.inside).push(bt);
    }
    sessions.set(key, s);
  });
  const by = {};
  let active = 0;
  for (const s of sessions.values()) {
    const pre = maxByType(s.before) || {}, post = maxByType(s.inside) || {};
    let any = false;
    for (const [k, n] of Object.entries(post)) {
      const d = Math.max(0, n - (pre[k] || 0));
      if (d) { by[k] = (by[k] || 0) + d; any = true; }
    }
    if (any) active++;
  }
  return { by, sessions: sessions.size, active };
}

/** One row per card (0 included), then the spawned types that are no card (built-ins such as general-purpose). Pure. */
export function agentRows({ by }, cards) {
  const set = new Set(cards);
  const rows = cards.map((name) => ({ name, spawns: by[name] || 0, card: true }));
  for (const [name, spawns] of Object.entries(by)) if (!set.has(name)) rows.push({ name, spawns, card: false });
  return rows.sort((a, b) => b.card - a.card || b.spawns - a.spawns || a.name.localeCompare(b.name));
}
export function renderAgents(rows, { sessions, active }, since = "") {
  const cards = rows.filter((r) => r.card);
  return [...rows.map((r) => `${r.name}: ${r.spawns}${r.card ? "" : " (not a card)"}`),
    `= agents ${cards.length} cards · ${rows.reduce((n, r) => n + r.spawns, 0)} spawns over ${sessions} sessions (${active} spawned any)${since ? ` since ${since}` : ""} · ${cards.filter((r) => !r.spawns).length} cards at 0`].join("\n");
}

// ---- CLI ------------------------------------------------------------------------------------------------

function gitRun(args, cwd) { return spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 << 20, timeout: 120_000 }); }
const VALUE = ["--since", "--ref", "--run", "--save", "--from", "--created", "--updated", "--cost", "--window", "--session", "--issue", "--out", "--store", "--cards"];
const BOOL = ["--json", "--help", "--force"];
const usageText = () => fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").filter((l) => /^\/\/ {3}(node |add )|^\/\/ {50,}#/.test(l)).map((l) => l.slice(3)).join("\n");

export function parseArgs(argv) {
  makeFlags(argv.filter((a, i) => !(i > 0 && VALUE.includes(argv[i - 1]))), [...VALUE, ...BOOL]);
  const o = { cmd: argv[0], files: [] };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (VALUE.includes(a)) o[a.slice(2)] = argv[++i];
    else if (a === "--json") o.json = true;
    else if (a === "--force") o.force = true;
    else if (a === "--help" || a === "-h") o.help = true;
    else o.files.push(a);
  }
  if (argv.includes("--help") || argv.includes("-h") || !argv.length) return { ...o, help: true };
  if (!["conflicts", "queue", "boarding", "catches", "transcripts", "store", "agents"].includes(o.cmd)) throw new Error(`unknown subcommand ${o.cmd}: conflicts | queue | boarding | catches | transcripts | store | agents`);
  if (o.cmd === "store") {
    o.action = o.files.shift();
    if (!STORE_ACTIONS.includes(o.action)) throw new Error(`store takes ${STORE_ACTIONS.join(" | ")} (got ${o.action ?? "nothing"})`);
    if (!o.window) throw new Error(`store ${o.action} takes --window <w>`);
    if (o.action === "add" && !o.session) throw new Error("store add takes --session <session_…> and its saved pages");
    if (o.action === "need" && !o.files.length) throw new Error("store need takes the window's session ids");
    if (o.action === "pull" && !o.issue === !o.from) throw new Error("store pull takes --issue <n> or --from <file>");
  }
  if (o.cmd === "queue" && !o.run && !o.files.length) throw new Error("queue takes saved jobs pages or --run <id>,<id>");
  if (o.cmd === "boarding" && !o.since && !o.from) throw new Error("boarding takes --since <iso> or --from <saved file>");
  if (o.cmd === "catches" && !o.since && !o.from) throw new Error("catches takes --since <iso> or --from <saved file>");
  if (o.cmd === "agents" && !o.files.length) throw new Error("agents takes the children's saved list_events pages");
  if (o.cmd === "agents" && o.since && !Number.isFinite(Date.parse(o.since))) throw new Error("--since takes an ISO time");
  if (o.cmd === "transcripts" && !o.files.length) throw new Error("transcripts takes one session's saved list_events pages");
  if ((o.created || o.updated) && !(o.created && o.updated)) throw new Error("--created and --updated go together (get_session's created_at and updated_at)");
  if (o.cost != null) { o.cost = Number(o.cost); if (!Number.isFinite(o.cost)) throw new Error("--cost takes a USD number"); }
  return o;
}

const readJson = (f) => parseJson(fs.readFileSync(path.resolve(f), "utf8"));

function storeMain(o, out) {
  const root = o.store ? path.resolve(o.store) : STORE_ROOT, w = o.window;
  if (o.action === "add") {
    const meta = o.created ? { created: o.created, updated: o.updated, ...(o.cost != null ? { cost: o.cost } : {}) } : null;
    const r = storeAdd({ root, window: w, session: o.session, texts: o.files.map((f) => fs.readFileSync(path.resolve(f), "utf8")), meta, force: o.force });
    out(r, r.unread ? `= store add ${r.session} UNREAD in ${w}: ${r.unread.join("; ")} — report this session unread` : [...r.lines, `= store add ${r.session} in ${w}: ${r.pages} pages`].join("\n"));
    if (r.unread) process.exit(3);
    return;
  }
  if (o.action === "need") {
    const n = storeNeed({ root, window: w, sessions: o.files });
    return out(n, [...n.need, `= need ${n.need.length} of ${n.need.length + n.have.length} sessions in ${w} (have ${n.have.length})`].join("\n"));
  }
  const recs = storeRecords(root, w);
  if (o.action === "list") return out(recs, renderStoreList(w, recs));
  if (o.action === "pack") {
    if (!recs.length) throw new Error(`no records in the ${w} store: \`store add\` or \`store pull\` first`);
    const body = packBody(w, recs), file = path.resolve(o.out || path.join(storeDir(root, w), "pack.md"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body + "\n");
    return out({ file, sessions: recs.length, chars: body.length },
      `= pack ${w} ${recs.length} sessions · ${body.length} chars → ${file}\npost it once: node tools/ci/gh-post.mjs --issue <retro issue> --body-file ${file}`);
  }
  const comments = o.from ? [{ body: fs.readFileSync(path.resolve(o.from), "utf8") }] : fetchComments(o.issue);
  const p = storePull({ root, window: w, comments });
  if (!p.packs) { console.error(`retro-stats: no \`\`\`retro-store block for ${w} in ${o.from || `#${o.issue}`}`); process.exit(1); }
  out(p, `= pull ${w} ${p.packs} pack(s): ${p.added} added, ${p.kept} kept (local and as new)`);
}

function main() {
  let o;
  try { o = parseArgs(process.argv.slice(2)); } catch (e) { console.error(`retro-stats: ${e.message}`); console.error(usageText()); process.exit(2); }
  if (o.help) { console.log(usageText()); process.exit(0); }
  const out = (rows, text) => console.log(o.json ? JSON.stringify(rows, null, 1) : text);
  if (o.cmd === "conflicts") {
    if (!o.ref) {
      const lag = deployRefLag();
      if (lag.stale !== false) console.error(staleRefMessage(lag));
      if (lag.stale) process.exit(1);
    }
    const prs = conflictReplay({ since: o.since || "", ref: o.ref || `origin/${DEPLOY}` });
    return out(prs, renderConflicts(prs));
  }
  if (o.cmd === "store") return storeMain(o, out);
  if (o.cmd === "queue") {
    let jobs = o.files.flatMap((f) => { const j = readJson(f); return Array.isArray(j) ? j : j.jobs || []; });
    for (const id of String(o.run || "").split(",").filter(Boolean)) {
      const r = api(`actions/runs/${id}/jobs?per_page=100`);
      if (r.error) throw new Error(`jobs of run ${id}: ${r.error}`);
      jobs = jobs.concat(r.json?.jobs || []);
    }
    const w = queueWaits(jobs);
    return out(w, renderQueue(w));
  }
  if (o.cmd === "catches") {
    let data;
    if (o.from) data = readJson(o.from);
    else {
      let jobs = o.files.flatMap((f) => { const j = readJson(f); return Array.isArray(j) ? j : j.jobs || []; });
      for (const id of String(o.run || "").split(",").filter(Boolean)) {
        const r = api(`actions/runs/${id}/jobs?per_page=100`);
        if (r.error) throw new Error(`jobs of run ${id}: ${r.error}`);
        jobs = jobs.concat(r.json?.jobs || []);
      }
      data = { prs: fetchCaught(o.since), jobs };
    }
    if (o.save) fs.writeFileSync(path.resolve(o.save), JSON.stringify(data, null, 1));
    const rows = catchRows(data);
    return out(rows, renderCatches(rows, (data.prs || []).length));
  }
  if (o.cmd === "boarding") {
    const data = o.from ? readJson(o.from) : fetchBoarding(o.since);
    if (o.save) fs.writeFileSync(path.resolve(o.save), JSON.stringify(data, null, 1));
    const g = boardingGaps(data);
    return out(g, renderBoarding(g, data.trains.length));
  }
  if (o.cmd === "agents") {
    const pages = o.files.map((f) => extractPage(fs.readFileSync(path.resolve(f), "utf8")).events);
    const since = o.since ? new Date(o.since).toISOString() : "";
    const a = agentSpawns(pages, { since });
    const rows = agentRows(a, o.cards ? cardNames(path.resolve(o.cards)) : cardNames());
    return out(rows, renderAgents(rows, a, since));
  }
  const s = transcriptStats(o.files.map((f) => fs.readFileSync(path.resolve(f), "utf8")), o.created ? o : null);
  if (s.misattributed) { console.log(`= transcript MISATTRIBUTED: ${s.misattributed.join("; ")} — report this session UNREAD`); process.exit(3); }
  out(s.lines, s.lines.join("\n"));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (e) { console.error(`retro-stats: ${e.message}`); process.exit(1); }
}

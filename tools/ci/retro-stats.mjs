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
//   node tools/ci/retro-stats.mjs transcripts <page.txt>... [--created <iso> --updated <iso> [--cost <usd>]]   # ONE session's saved
//                                                       # list_events pages (newest first): summary + tools, bash, denials, skills, agents,
//                                                       # waits-by-cause tallies; with --created, a page that is another session's ends the
//                                                       # read there (the clean prefix) and `= read k/N pages` reports the share
//   node tools/ci/retro-stats.mjs agents <page.txt>... [--since <iso>] [--cards <dir>]   # children's saved list_events
//                                                       # pages: spawns per agent card in the window, one row per card in
//                                                       # .claude/agents/ (0-spawn cards included), from subagent_stats.by_type
//   add --json to any subcommand for the rows instead of the text.
//
// conflicts without --ref compares origin/<deploy> with `git ls-remote` first: a lag refuses (exit 1) naming the fetch.
// Exit: 0 printed, 1 unreadable input, a failed fetch or a stale origin/<deploy>, 2 usage, 3 not even the first transcript page is the session's (MISATTRIBUTED).
import fs from "node:fs";
import path from "node:path";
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
const VALUE = ["--since", "--ref", "--run", "--save", "--from", "--created", "--updated", "--cost", "--cards"];
const BOOL = ["--json", "--help"];
const usageText = () => fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").filter((l) => /^\/\/ {3}(node |add )|^\/\/ {50,}#/.test(l)).map((l) => l.slice(3)).join("\n");

export function parseArgs(argv) {
  makeFlags(argv.filter((a, i) => !(i > 0 && VALUE.includes(argv[i - 1]))), [...VALUE, ...BOOL]);
  const o = { cmd: argv[0], files: [] };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (VALUE.includes(a)) o[a.slice(2)] = argv[++i];
    else if (a === "--json") o.json = true;
    else if (a === "--help" || a === "-h") o.help = true;
    else o.files.push(a);
  }
  if (argv.includes("--help") || argv.includes("-h") || !argv.length) return { ...o, help: true };
  if (!["conflicts", "queue", "boarding", "transcripts", "agents"].includes(o.cmd)) throw new Error(`unknown subcommand ${o.cmd}: conflicts | queue | boarding | transcripts | agents`);
  if (o.cmd === "queue" && !o.run && !o.files.length) throw new Error("queue takes saved jobs pages or --run <id>,<id>");
  if (o.cmd === "boarding" && !o.since && !o.from) throw new Error("boarding takes --since <iso> or --from <saved file>");
  if (o.cmd === "agents" && !o.files.length) throw new Error("agents takes the children's saved list_events pages");
  if (o.cmd === "agents" && o.since && !Number.isFinite(Date.parse(o.since))) throw new Error("--since takes an ISO time");
  if (o.cmd === "transcripts" && !o.files.length) throw new Error("transcripts takes one session's saved list_events pages");
  if ((o.created || o.updated) && !(o.created && o.updated)) throw new Error("--created and --updated go together (get_session's created_at and updated_at)");
  if (o.cost != null) { o.cost = Number(o.cost); if (!Number.isFinite(o.cost)) throw new Error("--cost takes a USD number"); }
  return o;
}

const readJson = (f) => parseJson(fs.readFileSync(path.resolve(f), "utf8"));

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
